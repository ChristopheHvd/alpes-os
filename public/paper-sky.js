const minute = 60_000;
const radians = Math.PI / 180;
const annecyDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
});

const blend = (from, to, t) => from + (to - from) * t;
const clamp = value => Math.min(1, Math.max(0, value));

function smooth(start, finish, input) {
  const t = clamp((input - start) / (finish - start));
  return t * t * (3 - 2 * t);
}

function solarTimes(now) {
  const parts = Object.fromEntries(annecyDate.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
  const latitude = 45.8992 * radians;
  const longitude = 6.1294;
  const midnight = Date.UTC(parts.year, parts.month - 1, parts.day);
  const startOfYear = Date.UTC(parts.year, 0, 1);
  // NOAA's fractional-year approximation at noon: gml.noaa.gov/grad/solcalc/solareqns.PDF
  const gamma = 2 * Math.PI * (midnight - startOfYear) / (Date.UTC(parts.year + 1, 0, 1) - startOfYear);
  const equation = 229.18 * (.000075 + .001868 * Math.cos(gamma) - .032077 * Math.sin(gamma)
    - .014615 * Math.cos(2 * gamma) - .040849 * Math.sin(2 * gamma));
  const declination = .006918 - .399912 * Math.cos(gamma) + .070257 * Math.sin(gamma)
    - .006758 * Math.cos(2 * gamma) + .000907 * Math.sin(2 * gamma)
    - .002697 * Math.cos(3 * gamma) + .00148 * Math.sin(3 * gamma);
  const noonUtc = 720 - 4 * longitude - equation;
  function boundary(zenith, direction) {
    const hourAngle = Math.acos(Math.cos(zenith * radians) / (Math.cos(latitude) * Math.cos(declination))
      - Math.tan(latitude) * Math.tan(declination)) / radians;
    return noonUtc + direction * 4 * hourAngle;
  }
  return {
    civilDawn: boundary(96, -1), dawn: boundary(90.833, -1),
    dusk: boundary(90.833, 1), civilDusk: boundary(96, 1),
    minutes: (now.getTime() - midnight) / minute,
  };
}

export function solarSceneAt(now) {
  const { civilDawn, dawn, dusk, civilDusk, minutes } = solarTimes(now);
  return {
    daylight: smooth(civilDawn - 18, dawn + 92, minutes) * (1 - smooth(dusk - 82, civilDusk + 18, minutes)),
    warmth: smooth(civilDawn - 20, dawn + 6, minutes) * (1 - smooth(dawn + 6, dawn + 108, minutes))
      + smooth(dusk - 110, dusk - 8, minutes) * (1 - smooth(dusk - 8, civilDusk + 17, minutes)),
    progress: clamp((minutes - dawn) / (dusk - dawn)),
    sunOpacity: smooth(dawn - 8, dawn + 7, minutes) * (1 - smooth(dusk - 7, dusk + 8, minutes)),
    starlight: 1 - smooth(civilDawn - 20, civilDawn, minutes) * (1 - smooth(civilDusk, civilDusk + 24, minutes)),
  };
}

const layers = [
  {
    day: [192, 204, 185], night: [130, 148, 157], warm: [225, 175, 140],
    points: [
      [0,.58], [.12,.51], [.22,.55], [.34,.4], [.44,.43], [.56,.26], [.62,.31],
      [.73,.11], [.76,.05], [.8,.18], [.84,.22], [.9,.35], [.94,.29], [1,.38],
      [1.08,.38],
    ],
  },
  {
    day: [165, 186, 168], night: [104, 127, 141], warm: [199, 144, 118],
    points: [
      [0,.66], [.12,.61], [.24,.63], [.34,.52], [.45,.49], [.53,.39], [.57,.43],
      [.63,.37], [.7,.49], [.75,.45], [.81,.5], [.86,.45], [.93,.36], [.98,.39],
      [1.08,.31],
    ],
  },
  {
    day: [139, 165, 147], night: [90, 114, 128], warm: [167, 127, 111],
    points: [
      [0,.77], [.13,.77], [.23,.67], [.34,.7], [.43,.57], [.54,.6], [.6,.68],
      [.71,.66], [.79,.61], [.89,.44], [.92,.47], [.96,.4], [1.08,.54],
    ],
  },
  {
    day: [104, 140, 123], night: [72, 101, 114], warm: [125, 108, 101],
    points: [
      [0,.92], [.14,.91], [.27,.83], [.4,.86], [.53,.7], [.61,.74], [.7,.77],
      [.78,.7], [.87,.67], [.92,.72], [1.08,.56],
    ],
  },
];
const stars = [
  [.23,.12,1], [.32,.24,1.3], [.41,.12,1.5], [.46,.33,.8], [.52,.19,.9],
  [.59,.085,.8], [.64,.165,1.3], [.69,.28,.8], [.72,.11,1.05], [.8,.18,1],
  [.84,.08,1.4], [.89,.33,1.1], [.91,.19,1.3], [.95,.1,.8], [.97,.26,1],
];
const mix = (from, to, t) => from.map((channel, i) => Math.round(blend(channel, to[i], clamp(t))));
const ink = (color, opacity = 1) => `rgba(${color.join(',')},${opacity})`;

function circle(ctx, x, y, radius, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fill();
}

function paintRidges(ctx, width, height, skyline, { daylight, warmth, progress }) {
  const valleyDepth = (height - skyline) * .16;
  for (const [index, layer] of layers.entries()) {
    const offset = index * valleyDepth;
    const vertices = layer.points.map(([x, y]) => [x * width, skyline * (.20 + y * .66) + offset]);
    const color = mix(mix(layer.night, layer.day, daylight), layer.warm, warmth * .59);
    const outline = mix(color, [54, 77, 77], .34);
    const wash = ctx.createLinearGradient(0, skyline * .21 + offset, 0, height);
    wash.addColorStop(0, ink(color));
    wash.addColorStop(.38, ink(color));
    wash.addColorStop(1, ink(color, 0));
    ctx.beginPath();
    ctx.moveTo(...vertices[0]);
    for (const [x, y] of vertices.slice(1)) ctx.lineTo(x, y);
    ctx.lineTo(width * 1.08, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fillStyle = wash;
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.lineWidth = .7;
    // The hatching swaps slopes as the sun moves past the highest point.
    const direction = progress < .5 ? 1 : -1;
    for (let i = 1; i < vertices.length - 1; i++) {
      const [x, y] = vertices[i];
      if (vertices[i - 1][1] <= y || vertices[i + 1][1] <= y) continue;
      for (let j = 0; j < 10; j++) {
        const down = j * 2.9;
        ctx.strokeStyle = ink(outline, (.7 - j * .045) * (.4 + daylight * .6));
        ctx.beginPath();
        ctx.moveTo(x - direction * down * .85, y + down);
        ctx.lineTo(x + direction * (20 - down * .55), y + down + 36);
        ctx.lineTo(x + direction * (50 + down), y + down + 60);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function ridgeHeight(position) {
  const points = layers[0].points;
  const next = points.findIndex(([x]) => x >= position);
  const [left, start] = points[next - 1];
  const [right, end] = points[next];
  return .20 + .66 * blend(start, end, (position - left) / (right - left));
}

function paintSky(ctx, width, height, scene) {
  const { daylight, warmth, progress, sunOpacity, starlight } = scene;
  ctx.clearRect(0, 0, width, height);
  const shade = ctx.createLinearGradient(0, 0, width, 0);
  shade.addColorStop(0, ink([119, 142, 155], 0));
  shade.addColorStop(.43, ink([119, 142, 155], (1 - daylight) * .28));
  shade.addColorStop(.77, ink([100, 125, 141], (1 - daylight) * .55));
  shade.addColorStop(1, ink([92, 116, 135], (1 - daylight) * .61));
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);

  const mobile = width < 510;
  const skyline = Math.min(height, mobile ? 236 : 284);
  const start = mobile ? .43 : .34;
  const end = .92;
  const x = width * blend(start, end, progress);
  const radius = mobile ? 14 : 19;
  const horizon = skyline * blend(ridgeHeight(start), ridgeHeight(end), progress) + radius * .62;
  const y = blend(horizon, skyline * .116, Math.sin(Math.PI * progress));
  if (starlight > 0) {
    for (const [sx, sy, size] of stars) {
      circle(ctx, sx * width, sy * skyline, size, ink([255, 246, 220], starlight * size * .7));
    }
  }

  const glow = ctx.createRadialGradient(x, y, Math.min(radius * .35, skyline * .1), x, y, skyline * .74);
  const lightColor = mix([255, 247, 204], [255, 171, 106], warmth * .85);
  const radiance = Math.max(sunOpacity, warmth);
  glow.addColorStop(0, ink(lightColor, .73 * radiance));
  glow.addColorStop(.44, ink(lightColor, .28 * radiance));
  glow.addColorStop(1, ink(lightColor, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  if (sunOpacity > 0) {
    const sun = ctx.createLinearGradient(x, y - radius, x, y + radius);
    sun.addColorStop(0, ink(mix([255, 244, 202], [255, 204, 145], warmth), sunOpacity));
    sun.addColorStop(1, ink(mix([246, 216, 139], [239, 148, 87], warmth), sunOpacity));
    circle(ctx, x, y, radius, sun);
  }

  paintRidges(ctx, width, height, skyline, scene);
}

export function mountPaperSky(sky) {
  const canvas = sky.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let width = 0;
  let height = 0;

  function draw() {
    if (!width || !height || document.hidden) return;
    const scene = solarSceneAt(new Date());
    const paper = mix(mix([225, 232, 232], [234, 239, 227], scene.daylight), [248, 224, 204], scene.warmth * .8);
    sky.style.setProperty('--sky-paper', ink(paper));
    paintSky(ctx, width, height, scene);
  }

  new ResizeObserver(([entry]) => {
    ({ width, height } = entry.contentRect);
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  }).observe(canvas);

  document.addEventListener('visibilitychange', draw);
  function tick() {
    setTimeout(() => {
      draw();
      tick();
    }, minute - Date.now() % minute);
  }
  tick();
}
