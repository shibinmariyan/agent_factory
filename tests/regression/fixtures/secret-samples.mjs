// Fabricated secret samples for the handoff secret scan tests. Nothing else belongs in this file.
// Each value has the shape of a credential so that the scan can be tested against it. None is, or ever was, a working credential.
// This file is the only path excluded from GitHub secret scanning (.github/secret_scanning.yml). Do not put anything real here,
// and do not add other code or data: whatever is in this file is not scanned.
// Each entry: [name, sample, open], where `open` is true while the scan does not yet catch the sample. None is open since finding F5 was fixed.
export const SECRETS = [
  ['an npm token', '//registry.npmjs.org/:_authToken=npm_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8', false],
  ['an AWS key', 'AKIAIOSFODNN7EXAMPLE', false],
  ['password=', 'password=hunter2hunter2', false],
  ['a Postgres URL with a password (A32)', 'postgres://expense:S3cr3tPass99@db.internal:5432/expenses', false],
  ['a MongoDB SRV URL with a password', 'mongodb+srv://app:Pa55w0rdXYZ@cluster0.ab12c.mongodb.net/exp', false],
  ['an Azure Storage connection string', 'DefaultEndpointsProtocol=https;AccountName=expstore;AccountKey=q1w2e3r4t5y6u7i8o9p0asdfghjklzxcvbnm1234567890QWERTYUIOPASDFGH==;EndpointSuffix=core.windows.net', false],
  ['an Azure Service Bus connection string', 'Endpoint=sb://exp.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=abcd1234efgh5678ijkl9012mnop3456qrst7890uvw=', false],
  ['a Stripe live key', 'sk_live_51HxYzAbCdEfGhIjKlMnOpQrStUv', false],
  ['a Google API key', 'AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q', false],
];
