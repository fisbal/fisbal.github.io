# GPS OS (prototype)

Free, open-source navigation for phone, tablet and PC. One web app (PWA), no accounts, no keys.

## What it does
- Realistic map: 3D buildings, 3D terrain with hillshade, globe view from space, sky and sunlight.
- Four looks: Streets 3D, Satellite (Sentinel-2 worldwide, USGS high-res in the USA), Hybrid (satellite + labels + roads), Night (dark neon city, glowing roads).
- Pick your vehicle: real, detailed 3D car models drawn live on the map and turned to your heading. Ferrari 458 in red, black, pearl white and blue, plus a Mercedes G-Class and a Jeep (white, black or red), taxi (roof sign), police (flashing light bar), a Concept supercar and a see-through blue hologram, all with headlights, taillights and a soft ground shadow. A simple dot is there too. The 3D cars need the https link; opened by double-click you get flat icons instead.
- Travel modes: Car, Walk, Bike, Transit and Plane. On foot (and on transit until you board) you are a glossy 3D walking person that idles, walks or runs with your real speed (X Bot from mixamo.com, as shipped in the three.js examples). On a bus, metro or train the map shows that vehicle; in Plane mode, a plane. Transit trips come from Transitous (free, open GTFS router); airports from OurAirports (public domain).
- Live GPS with an honest accuracy circle, precision grade, latitude/longitude, altitude, speed, heading, fix age.
- Search (Photon, backup: Nominatim on Enter). Right-click on PC or long-press on touch to drop a pin anywhere.
- Car, bike and walking routes (FOSSGIS OSRM) with a glowing animated route, turn list, turn-by-turn banner, voice, auto-reroute, screen kept awake.
- Offline maps: Layers → "Download this area" saves the streets, labels, map icons and terrain (and satellite photos if you tick it) for the area on screen, with a size estimate, progress bar and cancel. Saved areas are listed with Show and Delete, drawn as a dashed outline on the map, and kept safe from the browser clearing space. With no internet the map, 3D buildings, your car, search of saved places (streets, shops, stations…) and the current route keep working, and a green "Offline" badge shows. Directions work offline too: the route is planned on the device from the saved map (car, bike or walking, one-way streets respected), with the same turn list, voice and turn-by-turn.
- Nearby (gas pump button): gas stations with the official live prices for all of Québec (Régie de l'énergie, updated within 5 minutes) for regular, super and diesel, sorted by best deal (pump price plus the extra driving), cheapest or closest, with what the cheapest saves on a fill. Food (open now, drive-thru, fast, café), groceries (Maxi, IGA, Metro, Super C, Provigo, dépanneurs, bakeries), stores (Costco, Walmart, Canadian Tire, Dollarama, Home Depot, Best Buy…), emergency (hospitals with ER, pharmacies, clinics, police, fire, one-tap 911 and Info-Santé 811), parking (free / paid, garages, street parking, "I parked here" with a walk-back route, meter reminder), rest stops (haltes routières, service areas, toilets) and EV charging. Around you, along the route ahead (one tap adds it as a stop and keeps guiding), or parking at your destination.
- Driver mode for ride, taxi and delivery drivers: shift timer, km from GPS, each trip's fare and tip, fuel cost from the live price, real net per hour, hotspots near you ranked by typical demand for the hour (airport, train/bus stations, nightlife, venues, hospitals, universities, hotels, malls, taxi stands), waiting spots near a hotspot, and a CSV log for taxes. Everything stays on the device.
- Live weather (cloud button with the temperature): the map shows the real weather around you, animated: rain slanted by the real wind with splashes, drifting snow, hail, fog closing in, cloud shadows sliding over the streets, a darker sky, lightning and (optional) rain and thunder sounds. The Night map comes on after sunset and your day map at sunrise, by itself. The card has now / feels like / wind / visibility, rain or snow starting or stopping in the next minutes, 12 hours, 6 days, an animated rain radar (Environment Canada 1 km radar in North America, RainViewer elsewhere), Québec 511 icy and snowy roads on the map, and the weather along your route at the time you will be there. While driving, bad roads (ice, snow, freezing rain, fog, storms, strong gusts) bring a card and a voice: be prudent, slow down, with a safe speed. Preview buttons show each effect. Sources: Open-Meteo, MSC GeoMet, RainViewer, Québec 511 (MTQ).
- Installable: "Install app on this device" (Chrome, Edge, Android) or Share > Add to Home Screen (iPhone, iPad).

## Open it
- **On this PC, quick look:** double-click `index.html` (location and maps work; offline saving needs a web address).
- **On phone, tablet and PC (recommended):** put this folder on a free static host so it gets an https link:
  1. Go to https://app.netlify.com/drop (free account) and drag the whole `gps-os` folder onto the page.
  2. Open the link it gives you on each device, allow location, then install it to the home screen.
  Other free hosts that work the same way: GitHub Pages (public repository), Cloudflare Pages.

## Where it lives
- Web: https://fisbal.github.io/gps-os/ (part of the MartinB OS Hub, https://fisbal.github.io/)
- Android, Windows and Mac apps are built by the hub's factory: https://github.com/fisbal/fisbal.github.io/releases/tag/gps-os-latest

## Credits and licences
Map data (c) OpenStreetMap contributors (ODbL). Vector tiles: OpenFreeMap. Imagery: Sentinel-2 cloudless by EOX (CC BY-NC-SA 4.0), USGS National Map (public domain). Elevation: AWS Terrain Tiles (Mapzen). Renderer: MapLibre GL JS (BSD-3). Routing: FOSSGIS OSRM. Search: Photon by komoot, Nominatim. Gas prices: Régie de l'énergie du Québec (regieessencequebec.ca). Places: OpenStreetMap via Overpass. Weather: Open-Meteo (CC BY 4.0). Radar: Environment and Climate Change Canada (MSC GeoMet), RainViewer. Winter road conditions: Québec 511 / MTQ (CC BY 4.0).

3D cars, rendered with three.js (MIT):
- Ferrari 458 Italia model by vicent091036 (https://sketchfab.com/models/57bf6cc56931426e87494f554df1dab6), as shipped in the three.js examples (`examples/models/gltf/ferrari.glb`).
- Car Concept by Eric Chadwick, Khronos glTF Sample Assets, CC BY 4.0, based on a CC0 model by Unity Fan.
- "Mercedes-Benz G-Class Free Download" by slowpoly (https://sketchfab.com/3d-models/mercedes-benz-g-class-free-download-975f1f41e7394703b1be23b67497dc90), CC BY 4.0. Texture resized and compressed.
- "JEEP COMPASS 2021" by fazt.3ds (https://sketchfab.com/3d-models/jeep-compass-2021-7181289a07794a6ead28ffd56bfbbc1d), CC BY 4.0. Compressed, body recoloured.
- Lost? Get help (red target button): your exact position averaged while you stand still (±m, plus code, degrees), call 911 / 112, text your position to your emergency contact (picked from your phone's contacts; a plain SMS works with no data), a breadcrumb trail with "Take me back" that works offline, and Home / nearest hospital by walking route or by a compass arrow that works with no signal. Your watch: turns, alerts and your SOS position as a phone notification your watch shows and buzzes for.
- My places: Home, Work and School chips under the search box (one tap = directions), Friends and Favourites with their own names, ☆ Save on any place, set a place from where you are, a search or a tap on the map, recent places, places you go often (learned on the device, "looks like Home"), a "Going home? 18 min" suggestion when you open the app, and route preferences (avoid tolls, highways, ferries through Valhalla). Typing "home" or a friend's name in search finds them first. Home is shared with the Lost? panel.
