# What changed (end-to-end encryption)

## How to run
    cd chatApplication && npm install && npm start
    cd ChatApplicationFrontend/frontend && npm install && npm run dev
Both users must log in ONCE after this update. Logging in opens the chat, which creates the user's key pair
and publishes the public key. Until then, messages to that user show "has not enabled encryption yet".

## Files
New:      frontend/src/services/e2ee.js        - all cryptography (ECDH P-256, HKDF-SHA256, AES-256-GCM)
New:      frontend/src/services/e2eeClient.js  - IndexedDB key storage + API calls + toasts
Changed:  frontend/src/components/ChatInput/ChatInput.jsx  - encrypts before socket.emit
Changed:  frontend/src/components/Messages/Messages.jsx    - decrypts after fetching, shows security code
Changed:  frontend/src/pages/Chat/Chat.jsx                 - creates/publishes the key pair on open
Changed:  frontend/src/components/Messages/Messages.css    - small banner style
Changed:  chatApplication/models/User.js  - new publicKey field
Changed:  chatApplication/index.js        - POST /keys, GET /keys/:username; /users no longer returns password hashes

## Baseline (plain text) mode for benchmarking
Add  VITE_E2EE=false  to the frontend .env and restart `npm run dev`. The app then behaves exactly as before.
Remove the line (or set true) for encrypted mode.

## Known limitations (state these in the paper)
- The private key lives only in that browser (IndexedDB). Clearing site data or switching browser means old encrypted
  messages cannot be read again.
- Old messages stored before this update remain plain text in MongoDB (they are displayed normally).
- The server still sees metadata: who talks to whom and when.
- Public keys are not authenticated (no login token exists), so an active relay could swap keys. The security code
  shown above the chat (and the warning when it changes) lets two users verify each other out of band.
