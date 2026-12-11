// =========================================================
// KONFIGURASI FIREBASE REALTIME DATABASE
// =========================================================
// Konfigurasi Web App dari Firebase Console (Project: aeroponik-93788)

window.AEROPONIK_FIREBASE_CONFIG = {
  apiKey: "AIzaSyAfhbQuCcrEUx67nd4uKaiPnxbEhSJqKqE",
  authDomain: "aeroponik-93788.firebaseapp.com",
  databaseURL: "https://aeroponik-93788-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "aeroponik-93788",
  storageBucket: "aeroponik-93788.firebasestorage.app",
  messagingSenderId: "765508015296",
  appId: "1:765508015296:web:d92bc22aceb133e9ec8925",
  measurementId: "G-T9RMW0ZNG6"
};

// Path di Firebase Realtime Database (harus sama dengan kode ESP32)
window.AEROPONIK_FIREBASE_PATHS = {
  latest: "aeroponik/terkini",
  history: "aeroponik/riwayat"
};
