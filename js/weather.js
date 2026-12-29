// filename: js/weather.js
// Client weather presentation: deterministic seeded server snapshots rendered
// through a capped 2D overlay with reduced-flash accessibility and sound mute.

export const WEATHER_LABELS = Object.freeze({
  clear: "Clear",
  clouds: "Cloudy",
  rain: "Rain",
  snow: "Snow",
  fog: "Fog",
  wind: "Windy",
  thunder: "Thunderstorm",
});

export function weatherLabel(type) {
  return WEATHER_LABELS[type] ?? "Clear";
}

export function weatherSummary(weather) {
  if (!weather) return "Weather unavailable";
  const label = weatherLabel(weather.type);
  const wind = weather.wind?.speed ? ` · wind ${weather.wind.speed} m/s` : "";
  return `${label}${wind}`;
}

export function reducedFlashOpacity(level, reduced = false) {
  const bounded = Math.max(0.2, Math.min(1, Number(level) || 0.5));
  return reduced ? Math.min(0.12, bounded * 0.12) : Math.min(0.6, bounded * 0.6);
}

export function activeLightningPulse(weather, now, previousNow) {
  if (!weather || weather.type !== "thunder" || !Array.isArray(weather.lightning)) return null;
  for (const pulse of weather.lightning) {
    if (pulse > previousNow && pulse <= now) return pulse;
  }
  return null;
}

export function particleBudget(weather, { low = false, touch = false } = {}) {
  if (!weather || weather.type === "clear") return 0;
  const base =
    weather.type === "rain" || weather.type === "thunder"
      ? 160
      : weather.type === "snow"
        ? 110
        : weather.type === "fog"
          ? 0
          : 40;
  const intensity = Math.max(0.3, Math.min(1, Number(weather.intensity) || 0.5));
  const scale = low ? 0.3 : touch ? 0.55 : 1;
  return Math.round(base * intensity * scale);
}

export class WeatherView {
  constructor({
    canvas,
    flash,
    getReducedFlash = () => false,
    getQuality = () => "medium",
    getTouch = () => false,
    isMuted = () => false,
    onThunder = () => {},
    now = () => Date.now(),
  } = {}) {
    this.canvas = canvas;
    this.ctx = canvas?.getContext?.("2d") ?? null;
    this.flash = flash;
    this.getReducedFlash = getReducedFlash;
    this.getQuality = getQuality;
    this.getTouch = getTouch;
    this.isMuted = isMuted;
    this.onThunder = onThunder;
    this.now = now;
    this.weather = null;
    this.lastNow = now();
    this.flashUntil = 0;
    this.flashLevel = 0;
    this.particles = [];
    this.lastPulse = 0;
    this.flashNow = 0; // 0 to 1, for a renderer that lights the sky itself
    this.overlay = true;
    this.sheltered = false;
    this.resize();
    addEventListener("resize", () => this.resize());
  }

  resize() {
    if (!this.canvas) return;
    const ratio = Math.min(1.5, window.devicePixelRatio || 1);
    this.width = Math.max(1, Math.round(window.innerWidth * ratio));
    this.height = Math.max(1, Math.round(window.innerHeight * ratio));
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.canvas.style.width = `${window.innerWidth}px`;
    this.canvas.style.height = `${window.innerHeight}px`;
    this.#seedParticles();
  }

  #seedParticles() {
    const count = particleBudget(this.weather, {
      low: /low/i.test(String(this.getQuality()?.label ?? this.getQuality())),
      touch: this.getTouch(),
    });
    this.particles = Array.from({ length: count }, (_, index) => ({
      x: ((index * 7919) % 1000) / 1000,
      y: ((index * 503) % 1000) / 1000,
      speed: 0.55 + ((index * 37) % 100) / 160,
      size: 0.6 + ((index * 19) % 100) / 200,
    }));
  }

  setWeather(weather) {
    const previous = this.weather;
    this.weather = weather ?? null;
    this.lastNow = this.now();
    this.canvas?.classList.remove("weather-fog", "weather-cloud");
    if (!weather || weather.type === "clear") {
      this.#clear();
      if (this.flash) this.flash.style.opacity = "0";
      if (previous?.type !== weather?.type) this.#seedParticles();
      return;
    }
    if (previous?.type !== weather.type || previous?.intensity !== weather.intensity) {
      this.#seedParticles();
    }
    this.canvas?.classList.toggle("weather-fog", weather.type === "fog");
    this.canvas?.classList.toggle("weather-cloud", weather.type === "clouds" || weather.type === "thunder");
  }

  /** Off when the renderer draws the weather in 3D. Thunder and its timing carry on either way. */
  setOverlay(on) {
    this.overlay = on === true;
    this.#syncOverlay();
  }

  setSheltered(on) {
    if (this.sheltered === (on === true)) return;
    this.sheltered = on === true;
    this.#syncOverlay();
  }

  #syncOverlay() {
    const visible = this.overlay && !this.sheltered;
    if (this.canvas) this.canvas.hidden = !visible;
    if (!visible && this.flash) this.flash.style.opacity = "0";
  }

  #clear() {
    if (!this.ctx) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  update(now = this.now(), dt = 0.016) {
    const weather = this.weather;
    if (!weather) return;
    if (!this.ctx || !this.canvas) return;
    if (document.hidden) return;
    this.#clear();
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const intensity = Math.max(0.15, Math.min(1, Number(weather.intensity) || 0.5));
    const wind = (weather.wind?.speed ?? 0) * 8;
    if (!this.overlay || this.sheltered) {
      /* drawn in 3D */
    } else if (weather.type === "rain" || weather.type === "thunder") {
      ctx.strokeStyle = weather.type === "thunder" ? "rgba(200,220,255,0.45)" : "rgba(205,225,245,0.38)";
      ctx.lineWidth = Math.max(1, w / 900);
      for (const p of this.particles) {
        const y = ((p.y + now / 1000 * p.speed * 1.6) % 1) * h;
        const x = ((p.x + now / 1000 * wind / Math.max(1, w)) % 1) * w;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 4 * (wind / 30 + 1), y + 18 * intensity);
        ctx.stroke();
      }
    } else if (weather.type === "snow") {
      ctx.fillStyle = "rgba(255,255,255,0.72)";
      for (const p of this.particles) {
        const y = ((p.y + now / 1000 * p.speed * 0.35) % 1) * h;
        const x = ((p.x + Math.sin(now / 1800 + p.y * 9) * 0.02 + now / 1000 * wind / Math.max(1, w) * 0.25) % 1 + 1) % 1 * w;
        ctx.beginPath();
        ctx.arc(x, y, 1.5 + p.size * 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weather.type === "fog" || weather.type === "clouds" || weather.type === "wind") {
      const shade = weather.type === "fog" ? 0.12 : weather.type === "clouds" ? 0.07 : 0.035;
      ctx.fillStyle = `rgba(210,220,224,${shade + intensity * 0.08})`;
      ctx.fillRect(0, 0, w, h);
    }

    if (weather.type === "thunder") {
      const pulse = activeLightningPulse(weather, now, this.lastNow);
      if (pulse) {
        this.flashUntil = now + 180;
        this.lastPulse = pulse;
        if (!this.isMuted()) this.onThunder(pulse);
      }
      const reduced = this.getReducedFlash() === true;
      const level = now < this.flashUntil ? reducedFlashOpacity(weather.intensity, reduced) : 0;
      this.flashNow = level;
      if (this.flash) this.flash.style.opacity = this.overlay && !this.sheltered ? String(level) : "0";
    } else {
      this.flashNow = 0;
      if (this.flash) this.flash.style.opacity = "0";
    }
    this.lastNow = now;
    void dt;
  }

  stop() {
    this.weather = null;
    this.#clear();
    if (this.flash) this.flash.style.opacity = "0";
  }
}
