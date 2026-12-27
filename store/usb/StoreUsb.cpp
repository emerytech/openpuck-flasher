// Read-only device discovery and per-user backup protection for the packaged
// app. No shell, driver install, firmware access or device writes.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <appmodel.h>
#include <cfgmgr32.h>
#include <wincrypt.h>
#include <dpapi.h>
#include <setupapi.h>
#include <initguid.h>
#include <winioctl.h>
#include <cstdio>
#include <cwchar>
#include <memory>
#include <string>
#include <string_view>

namespace {
using View = std::wstring_view;
using Text = std::wstring;

bool rootLetter(View path) {
    return path.size() == 3 && path[1] == L':' && path[2] == L'\\' &&
           ((path[0] >= L'A' && path[0] <= L'Z') || (path[0] >= L'a' && path[0] <= L'z'));
}

bool hex(View s, size_t length) {
    return s.size() == length && s.find_first_not_of(L"0123456789ABCDEF") == View::npos;
}

Text upper(Text s) {
    for (auto& c : s) if (c >= L'a' && c <= L'z') c = static_cast<wchar_t>(c - L'a' + L'A');
    return s;
}

// Only USBSTOR -> USB device, or USBSTOR -> one composite MI_nn -> USB
// device. Walking higher can accidentally return a hub's serial.
template<class Parent>
Text bootloaderId(Text current, Parent parent) {
    if (upper(current).compare(0, 8, L"USBSTOR\\") != 0) return {};
    for (int step = 0; step < 2; ++step) {
        current = upper(parent());
        const View id(current);
        if (id.size() < 22 || id.substr(0, 8) != L"USB\\VID_" ||
            !hex(id.substr(8, 4), 4) || id.substr(12, 5) != L"&PID_" ||
            !hex(id.substr(17, 4), 4)) return {};
        const auto tail = id.substr(21);
        if (tail[0] == L'\\' && hex(tail.substr(1), 16)) return Text(tail.substr(1));
        if (tail.size() <= 7 || tail.substr(0, 4) != L"&MI_" || !hex(tail.substr(4, 2), 2) ||
            tail[6] != L'\\' || tail.find(L'\\', 7) != View::npos) return {};
    }
    return {};
}

Text instanceId(DEVINST node) {
    wchar_t id[MAX_DEVICE_ID_LEN]{};
    return CM_Get_Device_IDW(node, id, MAX_DEVICE_ID_LEN, 0) == CR_SUCCESS ? Text(id) : Text();
}

Text readParentSerial(DEVINST node) {
    return bootloaderId(instanceId(node), [&node]() -> Text {
        DEVINST up{};
        if (CM_Get_Parent(&up, node, 0) != CR_SUCCESS) return {};
        node = up;
        return instanceId(node);
    });
}

// Request metadata only (desired access = 0). A volume and its physical disk
// have the same device number, but may have different partition numbers.
bool diskNumber(const wchar_t* path, DWORD& result) {
    HANDLE h = CreateFileW(path, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                           OPEN_EXISTING, 0, nullptr);
    if (h == INVALID_HANDLE_VALUE) return false;
    STORAGE_DEVICE_NUMBER number{};
    DWORD n{};
    const BOOL ok = DeviceIoControl(h, IOCTL_STORAGE_GET_DEVICE_NUMBER, nullptr, 0,
                                    &number, sizeof(number), &n, nullptr);
    CloseHandle(h);
    if (!ok || n != sizeof(number) || number.DeviceType != FILE_DEVICE_DISK ||
        number.DeviceNumber == MAXDWORD) return false;
    result = number.DeviceNumber;
    return true;
}

struct DeviceSet {
    HDEVINFO value = SetupDiGetClassDevsW(&GUID_DEVINTERFACE_DISK, nullptr, nullptr,
                                          DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
    ~DeviceSet() { if (value != INVALID_HANDLE_VALUE) SetupDiDestroyDeviceInfoList(value); }
};

Text serialForDisk(DWORD expected) {
    DeviceSet set;
    if (set.value == INVALID_HANDLE_VALUE) return {};
    Text serial;
    for (DWORD index = 0;; ++index) {
        SP_DEVICE_INTERFACE_DATA iface{};
        iface.cbSize = sizeof(iface);
        if (!SetupDiEnumDeviceInterfaces(set.value, nullptr, &GUID_DEVINTERFACE_DISK, index, &iface)) {
            return GetLastError() == ERROR_NO_MORE_ITEMS ? serial : Text();
        }
        DWORD size{};
        SetupDiGetDeviceInterfaceDetailW(set.value, &iface, nullptr, 0, &size, nullptr);
        if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || size < sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W) ||
            size > 65536) return {};
        auto storage = std::make_unique<unsigned char[]>(size);
        auto detail = reinterpret_cast<SP_DEVICE_INTERFACE_DETAIL_DATA_W*>(storage.get());
        detail->cbSize = sizeof(*detail);
        SP_DEVINFO_DATA info{};
        info.cbSize = sizeof(info);
        if (!SetupDiGetDeviceInterfaceDetailW(set.value, &iface, detail, size, nullptr, &info)) return {};
        DWORD found{};
        if (!diskNumber(detail->DevicePath, found) || found != expected) continue;
        if (!serial.empty()) return {};
        serial = readParentSerial(info.DevInst);
        if (serial.empty()) return {};
    }
}

Text identify(const wchar_t* root) {
    if (!rootLetter(root) || GetDriveTypeW(root) != DRIVE_REMOVABLE) return {};
    wchar_t volume[MAX_PATH]{}, after[MAX_PATH]{};
    if (!GetVolumeNameForVolumeMountPointW(root, volume, MAX_PATH)) return {};
    const Text drive = Text(L"\\\\.\\") + Text(root, 2);
    DWORD number{}, check{};
    if (!diskNumber(drive.c_str(), number)) return {};
    const auto serial = serialForDisk(number);
    if (serial.empty() || !GetVolumeNameForVolumeMountPointW(root, after, MAX_PATH) ||
        View(volume) != View(after) || !diskNumber(drive.c_str(), check) || check != number) return {};
    return serial;
}

// One backup per invocation. Bound both sides so the app never saves a blob
// this helper cannot read back. The extra byte detects oversize input at EOF.
constexpr DWORD backupLimit = 128 * 1024;

struct BackupBuffers {
    std::unique_ptr<BYTE[]> input = std::make_unique<BYTE[]>(backupLimit + 1);
    DATA_BLOB output{};
    ~BackupBuffers() {
        SecureZeroMemory(input.get(), backupLimit + 1);
        if (output.pbData) {
            SecureZeroMemory(output.pbData, output.cbData);
            LocalFree(output.pbData);
        }
    }
};

bool redirected(HANDLE handle) {
    const DWORD type = GetFileType(handle);
    return type == FILE_TYPE_PIPE || type == FILE_TYPE_DISK;
}

int backup(bool protect) {
    const HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
    const HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
    if (!redirected(in) || !redirected(out)) return 1;
    BackupBuffers buffers;
    DATA_BLOB input{0, buffers.input.get()};
    for (;;) {
        DWORD n{};
        if (!ReadFile(in, input.pbData + input.cbData, backupLimit + 1 - input.cbData, &n, nullptr)) {
            if (GetLastError() == ERROR_BROKEN_PIPE) break;
            return 1;
        }
        if (!n) break;
        input.cbData += n;
        if (input.cbData > backupLimit) return 1;
    }
    if (!input.cbData) return 1;
    // Default DPAPI scope is the current user. No prompts or plaintext fallback.
    auto& output = buffers.output;
    const BOOL ok = protect
        ? CryptProtectData(&input, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output)
        : CryptUnprotectData(&input, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output);
    if (!ok || !output.pbData || !output.cbData || output.cbData > backupLimit) return 1;
    for (DWORD sent = 0; sent < output.cbData;) {
        DWORD n{};
        if (!WriteFile(out, output.pbData + sent, output.cbData - sent, &n, nullptr) || !n) return 1;
        sent += n;
    }
    return 0;
}

int query(int argc, wchar_t** argv) {
    if (argc == 2 && View(argv[1]) == L"protect") return backup(true);
    if (argc == 2 && View(argv[1]) == L"unprotect") return backup(false);
    if (argc == 2 && View(argv[1]) == L"list") {
        DWORD mask = GetLogicalDrives();
        if (!mask) return 1;
        wchar_t root[] = L"A:\\";
        for (int index = 0; index < 26; ++index) {
            if (!(mask & (1UL << index))) continue;
            root[0] = static_cast<wchar_t>(L'A' + index);
            if (GetDriveTypeW(root) == DRIVE_REMOVABLE) std::wprintf(L"%ls\n", root);
        }
        return 0;
    }
    if (argc == 2 && View(argv[1]) == L"family") {
        wchar_t name[256]{};
        UINT32 length = 256;
        if (GetCurrentPackageFamilyName(&length, name) != ERROR_SUCCESS || !name[0]) return 1;
        std::wprintf(L"%ls\n", name);
        return 0;
    }
    if (argc == 3 && View(argv[1]) == L"id") {
        const auto serial = identify(argv[2]);
        if (serial.empty()) return 1;
        std::wprintf(L"%ls\n", serial.c_str());
        return 0;
    }
    return 2;
}
} // namespace

#ifndef STORE_USB_TEST
int wmain(int argc, wchar_t** argv) {
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOOPENFILEERRORBOX);
    try { return query(argc, argv); }
    catch (...) { return 1; }
}
#endif
