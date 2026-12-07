# Jelica – sopstveni online server

Ovaj server zamenjuje javni ntfy.sh. Isti server šalje i samu igru, pa svi igrači otvaraju **isti link** i ulaze u isti svet.

## Najlakše: Render.com (besplatno)
1. Napravi GitHub repo i ubaci ceo ovaj folder (server.js, package.json, Dockerfile, public/index.html).
2. render.com → New → Web Service → izaberi repo → Runtime: Node, Build: (prazno), Start: `node server.js`.
3. Dobiješ link tipa `https://jelica.onrender.com`. Pošalji ga svim igračima. Gotovo.

Napomena: besplatni Render uspava server posle ~15 min bez saobraćaja, a disk se briše pri restartu (sačuvani autoputevi/zahtevi mogu da se izgube; svako ipak čuva svoje stanje u svom pregledaču). Za trajno čuvanje koristi Fly.io/Railway sa volume-om na `/data`, ili jeftin VPS.

## Na svom računaru / VPS-u
```
node server.js        # port 3000 (ili PORT=8080 node server.js)
```
Otvori `http://IP:3000`. Za internet stavi iza HTTPS-a (Caddy/nginx/Cloudflare).

## Podešavanja (env)
- `PORT` (3000), `DATA_DIR` (./data), `KEEP_DAYS` (30), `RATE_PER_MIN` (1200 poruka/min po IP)

## Ako igru hostuješ drugde
Otvori je kao `igra.html?server=https://TVOJ-SERVER/svet`.

## Šta je promenjeno u igri
- Server umesto ntfy.sh (nema dnevnog limita poruka).
- Limit poruke podignut sa 3,9 KB na 900 KB, zastave do 192×128 px.
- Vazne poruke (autoputevi, zahtevi, zastave) se čuvaju 30 dana, a novi igrač ih dobija pri ulasku.
