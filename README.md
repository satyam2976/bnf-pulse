# BNF Pulse

Aapka BankNifty Combo (v7 / v11) backtest, current signal aur trade journal, ek phone app mein.

## Phone pe kaise install karein

iPhone APK nahi chalata. Ye app ek **web app (PWA)** hai, jo iPhone aur Android dono pe home screen pe app ki tarah install hoti hai.
Iske liye pehle is folder ko kisi HTTPS website pe daalna padta hai. Sabse aasaan aur free tareeka GitHub Pages hai:

1. github.com pe free account banao (agar nahi hai).
2. Naya repository banao, jaise `bnf-pulse`. Visibility: Public.
3. "uploading an existing file" pe click karo aur is `banknifty-app` folder ki **saari files** (index.html, app.js, app.css, engine.js, sw.js, manifest.webmanifest, candles.json, aur 4 `.png` icons) select ya drag karke upload karo. Commit karo.
4. Repository ke **Settings → Pages** mein jao. Source: "Deploy from a branch", Branch: `main`, folder `/ (root)`. Save.
5. 1–2 minute mein link milega: `https://<aapka-username>.github.io/bnf-pulse/`

Phir phone pe:

- **iPhone + Chrome:** link kholo → upar **Get app** dabao → app khud batayegi: address bar mein upar-right ka **Share** icon → **Add to Home Screen** → **Add**. (iOS 16.4 ya naya chahiye.)
- **iPhone + Safari:** link kholo → neeche **Share** → **Add to Home Screen** → **Add**.
- **Android (Chrome):** link kholo → **Get app** dabao → seedha **Install** ka popup aata hai.

iPhone pe APK file kisi bhi browser se install nahi hoti; Apple sirf App Store ki apps allow karta hai. Home Screen wali app bilkul app jaisi chalti hai: apna icon, full screen, offline.

Install hone ke baad app home screen se full screen khulti hai aur bina internet ke bhi chalti hai.

## Data update kaise karein

1. TradingView pe BankNifty ka **5 minute** chart kholo.
2. Chart ke menu se **Export chart data** karo (CSV file milegi).
3. App mein **Settings → Import CSV** se wo file chuno.
4. Naye candles jud jaate hain aur v7 / v11 dono ka backtest, signal aur saari stats apne aap dobara ban jaati hain.

## App ka update kaise aata hai

Jab naya version GitHub pe upload hota hai (aur `sw.js` mein `VERSION` badla jaata hai), install ki hui app khulte hi "New version ready" dikhati hai. **Reload** dabao, naya version aa jaata hai. Aapka data aur journal waise ke waise rehte hain.

## Data kahan save hota hai

Sab kuch (candles, settings, journal) **isi phone** ke andar save hota hai, kisi server pe nahi. Doosre phone pe le jaana ho to **Settings → Save backup**, aur naye phone pe **Restore backup**.
Agar iPhone pe app delete karte ho to uska data bhi delete ho jaata hai, isliye kabhi-kabhi backup le lena.

## Andar kya hai

| File | Kaam |
|---|---|
| `index.html`, `app.css`, `app.js` | App ke screens: Home, Months, Calendar, Trades, Journal, Stats, Settings |
| `engine.js` | v7 / v11 ka backtest engine (Python wale backtest se same result: v7 315 trades / 26,527 points, v11 426 trades / 28,640 points) |
| `candles.json` | Shuru ke 5-min candles, 27 Oct 2025 se 27 Nov 2026 |
| `sw.js`, `manifest.webmanifest`, `*.png` icons | Install aur offline chalne ke liye |

Default maan: 1 lot = 30 qty, charges ₹150 per lot per trade, margin ₹2,50,000 per lot, v11 trail 3 × ATR, 2 × ATR profit ke baad shuru. Ye sab Settings mein badle ja sakte hain.

Ye backtest purane data pe hai, aage ke profit ka vaada nahi.
