# 💬 DostChat — Private Real-Time Chat Website

Tumhare aur tumhare friend ke liye bani hui ek modern, fast aur private chat website — bina heavy signup/login ke!

## ✨ Features
- **Instant Real-Time Messaging** (Socket.IO)
- **Secret Room Code + Invite Link** (optional Room Password ke saath 🔒)
- **Online Status & Last Seen**
- **Typing Indicator** (`Rahul likh raha hai…`)
- **Delivery & Seen Ticks** (`✓` sent / `✓✓` delivered / blue `✓✓` seen)
- **Photos Sharing** (gallery, drag-and-drop, ya `Ctrl+V` paste + lightbox viewer)
- **Voice Notes** (direct mic record & play inside chat)
- **Emoji Reactions** (`❤️ 😂 😮 😢 👍 🔥`), **Built-in Emoji Picker**
- **Reply, Edit & Delete** (apna last message `↑` arrow se turant edit karo)
- **Search Messages**
- **Dark / Light Mode + 4 Accent Themes** (Violet, Ocean, Emerald, Sunset)
- **Sound & Browser Notifications**
- **Message History Saved** (`data/store.json` mein save hoti hai, refresh karne par bhi messages nahi jaate)
- **Phone + Desktop Responsive UI**

## 🚀 Apne PC par kaise chalayein
```bash
cd C:\Users\HP\dostchat
npm install
npm start
```
Uske baad browser mein kholo:
- **Apne PC par:** `http://localhost:3000`
- **Same Wi-Fi par phone se:** terminal mein dikhne wala `http://192.168.x.x:3000` link kholo (ya chat menu se **"Copy Wi-Fi / LAN Link"** dabao!)

## 🌍 Internet par friend ke saath kahin se bhi kaise chat karein (Free!)

### Option 1: Vercel.com (Recommended — India mein super fast & zero error!)
Vercel ke liye maine **Firebase Realtime Database** support already add kar diya hai (`public/transport.js`, `public/firebase-config.js`, `vercel.json`).
Bas **[VERCEL_SETUP.md](./VERCEL_SETUP.md)** ke 3 chhote steps follow karo — 3 minute mein live `https://...vercel.app` link mil jayega!

### Option 2: Render.com (Socket.IO backend ke saath)
1. Is folder ko GitHub repo par upload karo.
2. [Render.com](https://render.com) par free account banao → **New Web Service** → repo select karo.
3. **Build Command:** `npm install` | **Start Command:** `npm start`

### Option 3: Turant Share (Temporary Tunnel)
Agar abhi apne PC se direct friend ko link dena hai, to server chalte waqt ek naye terminal mein `cloudflared` ya `ngrok` chala sakte ho:
```bash
npx localtunnel --port 3000
```
Jo public `https://...` link milega, uspar `?room=DOST42` laga kar friend ko bhej do!
