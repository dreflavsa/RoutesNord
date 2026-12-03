#!/bin/sh
set -eu

API_URL=${API_URL:-http://localhost:3000}
API_URL=${API_URL%/}

summarize() {
  node -e '
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      const body = JSON.parse(input);
      const kind = process.argv[1];
      let output;
      if (kind === "health") output = body;
      else if (kind === "route") {
        const route = body.route;
        output = { success: body.success, from: route.from, to: route.to, mode: route.mode, distanceKm: route.distanceKm, durationMinutes: route.durationMinutes, segmentCount: route.segmentCount };
      } else if (kind === "alternatives") {
        output = { success: body.success, count: body.count, routes: body.routes.map(route => ({ mode: route.mode, distanceKm: route.distanceKm, durationMinutes: route.durationMinutes, segmentCount: route.segmentCount })) };
      } else if (kind === "cities") output = body;
      else output = { success: body.success, count: body.count, segments: body.segments };
      console.log(JSON.stringify(output, null, 2));
    });
  ' "$1"
}

printf 'RoutesNord read-only API demo at %s\n' "$API_URL"
printf '\n==> %s/api/health\n' "$API_URL"
curl --fail --silent --show-error "$API_URL/api/health" | summarize health

printf '\n\n==> Itinéraire shortest Ngaoundéré -> Garoua\n'
curl --fail --silent --show-error --get "$API_URL/api/routes" \
  --data-urlencode 'from=Ngaoundéré' \
  --data-urlencode 'to=Garoua' \
  --data-urlencode 'mode=shortest' | summarize route

printf '\n\n==> Itinéraires alternatifs fastest Ngaoundéré -> Garoua\n'
curl --fail --silent --show-error --get "$API_URL/api/routes/alternatives" \
  --data-urlencode 'from=Ngaoundéré' \
  --data-urlencode 'to=Garoua' \
  --data-urlencode 'mode=fastest' | summarize alternatives

printf '\n\n==> Villes accessibles en 180 minutes depuis Ngaoundéré\n'
curl --fail --silent --show-error --get "$API_URL/api/routes/accessible" \
  --data-urlencode 'from=Ngaoundéré' \
  --data-urlencode 'maxDurationMinutes=180' | summarize cities

printf '\n\n==> Segments fermés\n'
curl --fail --silent --show-error "$API_URL/api/roads/closed" | summarize segments

printf '\n\n==> Segments critiques\n'
curl --fail --silent --show-error "$API_URL/api/roads/critical" | summarize segments
printf '\n'
