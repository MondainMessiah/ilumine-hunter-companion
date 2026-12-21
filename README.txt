ILUMINE HUNTER COMPANION

An installable, mobile-friendly Tibia creature reference prototype.

Run locally:
- Serve this folder from a local web server (service workers require localhost or HTTPS).
- Open index.html through that server.
- For installation, deploy the folder to an HTTPS static host and use your browser's Install/Add to Home Screen option.

Data:
- The app requests the public TibiaData v4 creatures endpoint: https://api.tibiadata.com/v4/creatures
- API field formats can change. This prototype normalizes common field names, but elemental modifiers may not be supplied in the list response. The interface explicitly marks missing modifiers as "Not listed" rather than inventing values.
- This is an unofficial fan project and is not affiliated with CipSoft.
