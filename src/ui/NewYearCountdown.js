// 跨年当晚 2027 倒计时：默认仅在 12 月 31 日 18:00 至 1 月 1 日 00:00:12 自动显示。
// 支持 ?countdown=1 强制显示真实倒计时，?countdown=demo 预览最后 15 秒。

export const COUNTDOWN_TARGET_YEAR = 2027;
export const COUNTDOWN_START_HOUR = 18;
export const COUNTDOWN_CELEBRATE_MS = 12_000;
export const COUNTDOWN_DEMO_MS = 15_000;
export const COUNTDOWN_URGENT_MS = 10_000;

export function getCountdownState(now, options = {}) {
  const {
    force = false,
    demo = false,
    demoStartMs = null,
    targetYear = COUNTDOWN_TARGET_YEAR,
    celebrateMs = COUNTDOWN_CELEBRATE_MS,
  } = options;

  const midnight = new Date(targetYear, 0, 1, 0, 0, 0, 0);
  const showFrom = new Date(targetYear - 1, 11, 31, COUNTDOWN_START_HOUR, 0, 0, 0);
  const showUntil = new Date(midnight.getTime() + celebrateMs);
  const currentMs = now.getTime();

  if (demo) {
    const elapsed = demoStartMs === null ? 0 : Math.max(0, Date.now() - demoStartMs);
    const virtualMs = midnight.getTime() - COUNTDOWN_DEMO_MS + elapsed;
    if (virtualMs >= midnight.getTime()) {
      if (elapsed >= COUNTDOWN_DEMO_MS + celebrateMs) {
        return { visible: false, phase: 'hidden', remainingMs: 0, urgent: false, parts: null, force: true };
      }
      return {
        visible: true,
        phase: 'celebrate',
        remainingMs: 0,
        urgent: false,
        parts: { hours: 0, minutes: 0, seconds: 0 },
        force: true,
      };
    }
    return {
      visible: true,
      phase: 'countdown',
      remainingMs: midnight.getTime() - virtualMs,
      urgent: midnight.getTime() - virtualMs <= COUNTDOWN_URGENT_MS,
      parts: splitDuration(midnight.getTime() - virtualMs),
      force: true,
    };
  }

  if (!force && (currentMs < showFrom.getTime() || currentMs > showUntil.getTime())) {
    return { visible: false, phase: 'hidden', remainingMs: 0, urgent: false, parts: null, force: false };
  }

  if (currentMs >= midnight.getTime()) {
    return {
      visible: true,
      phase: 'celebrate',
      remainingMs: 0,
      urgent: false,
      parts: { hours: 0, minutes: 0, seconds: 0 },
      force,
    };
  }

  const remainingMs = midnight.getTime() - currentMs;
  return {
    visible: true,
    phase: 'countdown',
    remainingMs,
    urgent: remainingMs <= COUNTDOWN_URGENT_MS,
    parts: splitDuration(remainingMs),
    force,
  };
}

export function splitDuration(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  return {
    hours: Math.floor(totalSeconds / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60,
  };
}

export function formatCountdown(parts) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(parts.hours)}:${pad(parts.minutes)}:${pad(parts.seconds)}`;
}

export function parseCountdownOption(search) {
  const value = new URLSearchParams(search).get('countdown');
  if (value === 'demo') return { demo: true, force: false };
  if (value === '1' || value === 'true' || value === 'show') return { demo: false, force: true };
  return { demo: false, force: false };
}

export class NewYearCountdown {
  constructor({
    element,
    digitsElement,
    labelElement,
    subElement,
    search = '',
    onMidnight = null,
    onTick = null,
    intervalMs = 200,
    now = () => new Date(),
  } = {}) {
    this.element = element || document.getElementById('newyear-countdown');
    this.digitsElement = digitsElement || document.getElementById('countdown-digits');
    this.labelElement = labelElement || document.getElementById('countdown-label');
    this.subElement = subElement || document.getElementById('countdown-sub');
    this.onMidnight = onMidnight;
    this.onTick = onTick;
    this.intervalMs = intervalMs;
    this.now = now;
    const option = parseCountdownOption(search);
    this.force = option.force;
    this.demo = option.demo;
    this.demoStartMs = null;
    this.timer = null;
    this.dismissed = false;
    this.midnightFired = false;
    this.lastRendered = '';
    this.wasVisible = false;
  }

  start() {
    if (this.demo) this.demoStartMs = Date.now();
    this.tick();
    if (!this.timer) this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  dismiss() {
    this.dismissed = true;
    this._setVisible(false);
  }

  tick() {
    if (!this.element || this.dismissed) return;
    const state = getCountdownState(this.now(), {
      force: this.force,
      demo: this.demo,
      demoStartMs: this.demoStartMs,
    });
    this._setVisible(state.visible);
    if (!state.visible) {
      this.lastRendered = '';
      this.element.classList.remove('is-fullscreen', 'is-celebrate', 'is-urgent');
      return;
    }

    if (state.phase === 'celebrate') {
      const key = 'celebrate';
      if (key !== this.lastRendered) {
        this.lastRendered = key;
        this.element.classList.add('is-fullscreen');
        this.element.classList.add('is-celebrate');
        this.element.classList.remove('is-urgent');
        if (this.labelElement) this.labelElement.textContent = '跨入 2027';
        if (this.digitsElement) this.digitsElement.textContent = '2027';
        if (this.subElement) this.subElement.textContent = '新年快乐 · 愿新的一年，所念皆如愿';
      }
      if (!this.midnightFired) {
        this.midnightFired = true;
        this.onMidnight?.();
      }
      return;
    }

    const text = formatCountdown(state.parts);
    if (text === this.lastRendered) return;
    this.lastRendered = text;
    this.element.classList.remove('is-celebrate');
    this.element.classList.toggle('is-urgent', state.urgent);
    this.element.classList.toggle('is-fullscreen', state.urgent);
    if (this.labelElement) this.labelElement.textContent = '距离 2027 还有';
    if (this.digitsElement) this.digitsElement.textContent = text;
    if (this.subElement) this.subElement.textContent = state.urgent ? '最后 10 秒 · 一起跨入 2027 ✦' : '星河跨年树 · 一起迎接新年';
    this.onTick?.({ text, parts: state.parts, remainingMs: state.remainingMs, urgent: state.urgent });
  }

  _setVisible(visible) {
    if (visible === this.wasVisible) return;
    this.wasVisible = visible;
    this.element.classList.toggle('hidden', !visible);
    if (visible) {
      requestAnimationFrame(() => this.element.classList.add('is-visible'));
    } else {
      this.element.classList.remove('is-visible');
    }
  }
}
