#define STORE_USB_TEST
#include "StoreUsb.cpp"

int wmain(int argc, wchar_t** argv) {
    if (argc != 1 || query(argc, argv) != 2) return 1;
    if (!rootLetter(L"z:\\") || !rootLetter(L"A:\\") || rootLetter(L"A:") ||
        rootLetter(L"1:\\") || rootLetter(L"E:\\file") || rootLetter(L"E:/")) return 2;
    const Text disk = L"USBSTOR\\Disk&Ven_UF2\\001";
    const Text usb = L"USB\\VID_1234&PID_ABcD\\00000000deAdbeef";
    const Text interfaceId = L"USB\\VID_1234&PID_abcd&MI_00\\1&2";
    const Text serial = L"00000000DEADBEEF";
    auto resolve = [&](Text first, Text second = {}) {
        int n = 0;
        return bootloaderId(disk, [&]() { return ++n == 1 ? first : n == 2 ? second : usb; });
    };
    if (resolve(usb) != serial || resolve(interfaceId, usb) != serial) return 3;
    if (!bootloaderId(L"SCSI\\Disk", [&] { return usb; }).empty()) return 4;
    if (!resolve(interfaceId, interfaceId).empty()) return 5;
    for (const Text& bad : { Text(), Text(L"USB\\ROOT_HUB30\\1"), usb + L"0", usb.substr(0, usb.size() - 1),
                              Text(L"USB\\VID_1234&PID_ABCD\\000000000000000X"),
                              Text(L"USB\\VID_1234&PID_ABCD&MI_XX\\1"),
                              Text(L"USB\\VID_12&PID_ABCD\\0000000000000001") }) {
        if (!resolve(bad, usb).empty() || !resolve(interfaceId, bad).empty()) return 6;
    }
    std::puts("PASS removable root and USB instance ID fixtures");
    return 0;
}
