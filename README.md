# Car Fuel Cards

Two dependency-free Lovelace cards to explore your car's fuel consumption in Home Assistant.
They work with any integration that exposes an **odometer** and a **fuel level** sensor
(Renault / Dacia, and most other connected-car integrations).

| Card | What it shows |
|---|---|
| `car-fuel-history-card` | Consumption (L/100km), distance and tank level. You pick week, month, 3 months, year or your own dates, and move back and forth with arrows. Tap a bar to see that period's details in all three charts; hover or drag on the tank chart to read the level. |
| `car-trips-card` | Recent trips grouped by day with daily totals and colour-coded consumption. Shows a few at a time with a "Show more" button. |

The UI is available in English and Spanish and follows your Home Assistant language.

## Installation

### HACS (custom repository)

1. HACS → ⋮ → **Custom repositories** → add `https://github.com/jesuslg123/ha-car-fuel-cards`, category **Dashboard**.
2. Install **Car Fuel Cards** and reload the browser.

### Manual

Copy `dist/car-fuel-cards.js` to `/config/www/` and add it as a dashboard resource:
`/local/car-fuel-cards.js` (type: JavaScript module).

## car-fuel-history-card

Reads Home Assistant's **long-term statistics**, which are never purged. You can go back as far as
your data goes, and no extra sensors are needed.

```yaml
type: custom:car-fuel-history-card
mileage: sensor.my_car_mileage        # odometer, km (needs state_class)
fuel: sensor.my_car_fuel_quantity     # fuel in tank, L (needs state_class)
```

| Option | Default | Description |
|---|---|---|
| `mileage` | **required** | Odometer sensor (km) with long-term statistics |
| `fuel` | **required** | Fuel quantity sensor (L) with long-term statistics |
| `title` | `History` | Card title |
| `default_mode` | `month` | `week`, `month`, `quarter`, `year` or `custom` |
| `min_km` | `40` | Periods with less distance are drawn lighter (low-confidence value) |
| `good_below` / `bad_above` | `5.5` / `7` | L/100km colour thresholds (green / orange / red) |
| `language` | HA language | Force `en` or `es` |

How consumption is calculated: the litres of each tank are spread over the trips made with it (see
[whole litres](#whole-litres)), then added up per period. Filling the tank never shows as negative consumption.

## car-trips-card

Needs a sensor that keeps a list of trips in an attribute. A ready-to-use template package is in
[`examples/car_trips_package.yaml`](examples/car_trips_package.yaml): copy it, change the two source entities, restart.
It also creates **Car average consumption since refuel**, handy as a tile.

If the car doesn't report right after refuelling (some only report when switched off *and* locked), the refuel shows up at the end of the next trip. That trip is then estimated with your car's average and shown in blue with a ⛽ mark. Every refuel also gets its own row with the litres added and the gauge before and after.

Upgrading from v1.1: replace the package with the new one. It keeps the raw readings in a new attribute, so its trip list starts again from empty.

```yaml
type: custom:car-trips-card
entity: sensor.car_last_trip_consumption
```

| Option | Default | Description |
|---|---|---|
| `entity` | **required** | Sensor with the trips attribute |
| `attribute` | `trips` | Attribute holding the list (`{end, km, litres, l100, refuel, estimated}` items; refuels also carry `from` and `to`, the gauge before and after) |
| `title` | `Recent trips` | Card title |
| `page_size` | `8` | Trips loaded per page |
| `min_km` | `15` | Shorter trips show their consumption greyed out (rough value), or "short" with raw whole litres |
| `good_below` / `bad_above` | `5.5` / `7` | L/100km colour thresholds |
| `language` | HA language | Force `en` or `es` |

## Whole litres

Many cars report the tank level in whole litres, so a 3 km trip shows as 0 L/100km or 33 L/100km. Both the history card
and the example package correct for this. "23 L" is read as "somewhere from 23 to 24 L", and each tank is solved as a
whole: the most likely real level at every reading, given that trips vary around your car's own average, which is learned
from your data.

Typical error per trip in simulated driving (trips varying by 1.3 L/100km):

| Trip length | Raw readings | Spread |
|---|---|---|
| up to 15 km | 9.2 L/100km | 1.6 L/100km |
| 15 to 50 km | 1.6 L/100km | 0.9 L/100km |
| over 50 km | 0.5 L/100km | 0.4 L/100km |

Very short trips end up close to your average, because the readings can't tell them apart. That's why the trips card shows them
greyed out. Recent values can change a little when the next litre drops.

## License

MIT
