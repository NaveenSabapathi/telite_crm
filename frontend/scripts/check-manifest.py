"""Check the final merged Android manifest rather than only the application source."""
from pathlib import Path
import xml.etree.ElementTree as ET

root = Path('app/build/intermediates')
files = list(root.glob('merged_manifests/debug/**/AndroidManifest.xml'))
if not files:
    raise SystemExit('Build assembleDebug before checking merged permissions')
ns = '{http://schemas.android.com/apk/res/android}'
for path in files:
    manifest = ET.parse(path).getroot()
    permissions = {p.get(ns + 'name') for p in manifest.findall('uses-permission')}
    required = {'INTERNET', 'CAMERA', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS'}
    assert {'android.permission.' + p for p in required} <= permissions, permissions
    forbidden = {'ACCESS_BACKGROUND_LOCATION', 'READ_SMS', 'READ_CONTACTS', 'READ_CALL_LOG', 'MANAGE_EXTERNAL_STORAGE', 'SCHEDULE_EXACT_ALARM', 'USE_EXACT_ALARM', 'RECORD_AUDIO', 'READ_MEDIA_IMAGES', 'READ_MEDIA_VIDEO', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE'}
    assert not {'android.permission.' + p for p in forbidden} & permissions, permissions
    app = manifest.find('application')
    assert app.get(ns + 'usesCleartextTraffic') == 'false'
    assert app.get(ns + 'allowBackup') == 'false'
    print('Verified foreground-only manifest:', path)
