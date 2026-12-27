// Partner Center assigns these values. No certificate, API credential or store
// password is involved in preparing an MSIX.
const rehearsal = {
  name: 'Couchside.OpenPuck.PackagingTest',
  publisher: 'CN=Couchside Packaging Test',
  publisherDisplayName: 'Couchside Packaging Test',
  version: '2.0.0.0',
};

function validate(identity, test = false) {
  if (!identity || typeof identity !== 'object' ||
      Object.keys(identity).sort().join(',') !== 'name,publisher,publisherDisplayName,version' ||
      Object.values(identity).some(v => typeof v !== 'string' || !v.trim() || v !== v.trim() || /[\x00-\x1f]/.test(v)))
    throw new Error('Expected name, publisher, publisherDisplayName and version only.');
  const { name, publisher, publisherDisplayName, version } = identity;
  if (!/^[a-zA-Z0-9.-]{3,50}$/.test(name) || !/^CN=.+/.test(publisher))
    throw new Error('Copy the exact package name and CN= publisher from Product identity.');
  if (!test && [name, publisher, publisherDisplayName].some(v => /packaging[ ]?test|localpilot|placeholder|example|^CN=0{8}-/i.test(v)))
    throw new Error('Replace the test identity with your reserved Store identity.');
  if (!/^[1-9]\d{0,4}(?:\.(?:0|[1-9]\d{0,4})){2}\.0$/.test(version) || version.split('.').some(v => Number(v) > 65535))
    throw new Error('Use a four-part Store version ending in .0 with components up to 65535.');
}

function xml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function manifest(identity, test = false) {
  validate(identity, test);
  const name = 'Couchside OpenPuck Flasher' + (test ? ' (packaging test)' : '');
  const description = 'Inspect receivers, manage pairing and install OpenPuck firmware over USB.';
  return `<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
         xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
         xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"
         xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
         IgnorableNamespaces="uap uap10 rescap">
  <Identity Name="${identity.name}" Publisher="${xml(identity.publisher)}" Version="${identity.version}" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>${name}</DisplayName>
    <PublisherDisplayName>${xml(identity.publisherDisplayName)}</PublisherDisplayName>
    <Description>${description}</Description>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Resources><Resource Language="en-US" /></Resources>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Capabilities><rescap:Capability Name="runFullTrust" /></Capabilities>
  <Applications>
    <Application Id="OpenPuck" Executable="app\\Couchside OpenPuck Flasher.exe" uap10:RuntimeBehavior="packagedClassicApp" uap10:TrustLevel="mediumIL">
      <uap:VisualElements DisplayName="${name}" Description="${description}"
          Square150x150Logo="Assets\\Square150x150Logo.png" Square44x44Logo="Assets\\Square44x44Logo.png" BackgroundColor="#0B1220" />
    </Application>
  </Applications>
</Package>
`;
}

module.exports = { rehearsal, manifest };
