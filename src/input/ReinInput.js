/**
 * Unified Maker-Hook input system for Mouse (LMB/RMB), Laptop Trackpad/Keyboard,
 * and Phone Multi-Touch dual paddles.
 */
export class ReinInput {
  constructor(canvas) {
    this.canvas = canvas;
    this.enabled = false;
    this.blockedByUI = false;

    this.raw = {
      lmb: false,
      rmb: false,
      keyLeft: false,
      keyRight: false,
      keySpace: false,
      keyUp: false,
      keyDown: false,
      keyShift: false,
      touchLeft: false,
      touchRight: false,
      touchBreach: false,
      touchSurge: 0,
      touchDive: 0,
      scrollBoost: 0,
      scrollDive: 0,
    };

    // Smoothed public output state
    this.leftPull = 0;
    this.rightPull = 0;
    this.bothHeave = false;
    this.surge = 0;
    this.dive = 0;
    this.spurImpulse = 0;

    // Alternating click rhythm detector (spurs tail fluke!)
    this._lastClickSide = null;
    this._lastClickTime = 0;

    // Action callbacks
    this.onAnchorToggle = null;
    this.onSonar = null;
    this.onCameraCycle = null;
    this.onWeatherShift = null;
    this.onPhotoToggle = null;
    this.onCampToggle = null;
    this.onHarvestSide = null;

    this._touchIds = { left: null, right: null, leftStartY: 0, rightStartY: 0 };
    this._bindEvents();
  }

  _registerClick(side) {
    const now = performance.now();
    if (this._lastClickSide && this._lastClickSide !== side && now - this._lastClickTime < 620) {
      this.spurImpulse = Math.min(1.8, this.spurImpulse + 0.55);
    }
    this._lastClickSide = side;
    this._lastClickTime = now;
    if (this.onHarvestSide) {
      this.onHarvestSide(side);
    }
  }

  _bindEvents() {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled || this.blockedByUI) return;
      if (e.button === 0) {
        this.raw.lmb = true;
        this._registerClick('left');
      } else if (e.button === 2) {
        e.preventDefault();
        this.raw.rmb = true;
        this._registerClick('right');
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.raw.lmb = false;
      else if (e.button === 2) this.raw.rmb = false;
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.enabled || this.blockedByUI) return;
        if (e.deltaY < 0) {
          this.raw.scrollBoost = Math.min(1.0, this.raw.scrollBoost + 0.45);
          this.raw.scrollDive = 0;
        } else {
          this.raw.scrollDive = Math.min(1.0, this.raw.scrollDive + 0.45);
          this.raw.scrollBoost = 0;
        }
      },
      { passive: true }
    );

    window.addEventListener('blur', () => {
      this.clearAll();
    });

    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (code === 'Escape') {
        if (this.onPhotoToggle && document.body.dataset.mode === 'photo') {
          this.onPhotoToggle();
        }
        return;
      }
      if (!this.enabled) return;

      if (code === 'KeyP') {
        this.onPhotoToggle?.();
        return;
      }
      if (this.blockedByUI && code !== 'KeyB' && code !== 'KeyF') return;

      if (code === 'KeyA' || code === 'ArrowLeft') this.raw.keyLeft = true;
      else if (code === 'KeyD' || code === 'ArrowRight') this.raw.keyRight = true;
      else if (code === 'KeyW' || code === 'ArrowUp') this.raw.keyUp = true;
      else if (code === 'KeyS' || code === 'ArrowDown') this.raw.keyDown = true;
      else if (code === 'ShiftLeft' || code === 'ShiftRight') this.raw.keyShift = true;
      else if (code === 'Space') {
        e.preventDefault();
        this.raw.keySpace = true;
      } else if (code === 'KeyF') this.onAnchorToggle?.();
      else if (code === 'KeyB') this.onCampToggle?.();
      else if (code === 'KeyE') this.onSonar?.();
      else if (code === 'KeyC') this.onCameraCycle?.();
      else if (code === 'KeyV') this.onWeatherShift?.();
    });

    window.addEventListener('keyup', (e) => {
      const code = e.code;
      if (code === 'KeyA' || code === 'ArrowLeft') this.raw.keyLeft = false;
      else if (code === 'KeyD' || code === 'ArrowRight') this.raw.keyRight = false;
      else if (code === 'KeyW' || code === 'ArrowUp') this.raw.keyUp = false;
      else if (code === 'KeyS' || code === 'ArrowDown') this.raw.keyDown = false;
      else if (code === 'ShiftLeft' || code === 'ShiftRight') this.raw.keyShift = false;
      else if (code === 'Space') this.raw.keySpace = false;
    });
  }

  bindTouchControls(leftEl, rightEl, breachEl) {
    const handleStart = (side, el) => (e) => {
      e.preventDefault();
      if (!this.enabled || this.blockedByUI) return;
      for (const touch of e.changedTouches) {
        if (this._touchIds[side] === null) {
          this._touchIds[side] = touch.identifier;
          this._touchIds[side === 'left' ? 'leftStartY' : 'rightStartY'] = touch.clientY;
          this.raw[side === 'left' ? 'touchLeft' : 'touchRight'] = true;
          el.classList.add('active');
          this._registerClick(side);
        }
      }
    };

    const handleMove = (side) => (e) => {
      e.preventDefault();
      for (const touch of e.changedTouches) {
        if (touch.identifier === this._touchIds[side]) {
          const startY = this._touchIds[side === 'left' ? 'leftStartY' : 'rightStartY'];
          const dy = startY - touch.clientY; // positive = dragged UP (surge)
          if (dy > 16) {
            this.raw.touchSurge = Math.min(1.0, (dy - 16) / 68);
            this.raw.touchDive = 0;
          } else if (dy < -16) {
            this.raw.touchDive = Math.min(1.0, (-dy - 16) / 68);
            this.raw.touchSurge = 0;
          } else {
            this.raw.touchSurge = 0;
            this.raw.touchDive = 0;
          }
        }
      }
    };

    const handleEnd = (side, el) => (e) => {
      for (const touch of e.changedTouches) {
        if (touch.identifier === this._touchIds[side]) {
          this._touchIds[side] = null;
          this.raw[side === 'left' ? 'touchLeft' : 'touchRight'] = false;
          el.classList.remove('active');
          if (!this.raw.touchLeft && !this.raw.touchRight) {
            this.raw.touchSurge = 0;
            this.raw.touchDive = 0;
          }
        }
      }
    };

    leftEl.addEventListener('touchstart', handleStart('left', leftEl), { passive: false });
    leftEl.addEventListener('touchmove', handleMove('left'), { passive: false });
    leftEl.addEventListener('touchend', handleEnd('left', leftEl));
    leftEl.addEventListener('touchcancel', handleEnd('left', leftEl));

    rightEl.addEventListener('touchstart', handleStart('right', rightEl), { passive: false });
    rightEl.addEventListener('touchmove', handleMove('right'), { passive: false });
    rightEl.addEventListener('touchend', handleEnd('right', rightEl));
    rightEl.addEventListener('touchcancel', handleEnd('right', rightEl));

    breachEl.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this.raw.touchBreach = true;
    }, { passive: false });
    breachEl.addEventListener('touchend', () => {
      this.raw.touchBreach = false;
    });
    breachEl.addEventListener('touchcancel', () => {
      this.raw.touchBreach = false;
    });
  }

  clearAll() {
    Object.keys(this.raw).forEach((k) => {
      this.raw[k] = typeof this.raw[k] === 'boolean' ? false : 0;
    });
  }

  update(dt) {
    if (!this.enabled || this.blockedByUI) {
      this.leftPull *= Math.max(0, 1 - dt * 8);
      this.rightPull *= Math.max(0, 1 - dt * 8);
      this.bothHeave = false;
      this.surge *= Math.max(0, 1 - dt * 6);
      this.dive *= Math.max(0, 1 - dt * 6);
      return;
    }

    const wantL = this.raw.lmb || this.raw.keyLeft || this.raw.touchLeft ? 1 : 0;
    const wantR = this.raw.rmb || this.raw.keyRight || this.raw.touchRight ? 1 : 0;
    const bothRaw = (wantL && wantR) || this.raw.keySpace || this.raw.touchBreach;

    const smooth = 1.0 - Math.exp(-dt * 11.0);
    this.leftPull += (wantL - this.leftPull) * smooth;
    this.rightPull += (wantR - this.rightPull) * smooth;
    this.bothHeave = Boolean(bothRaw);

    const wantSurge = Math.max(
      this.raw.keyUp ? 1 : 0,
      this.raw.touchSurge,
      this.raw.scrollBoost
    );
    const wantDive = Math.max(
      this.raw.keyDown || this.raw.keyShift ? 1 : 0,
      this.raw.touchDive,
      this.raw.scrollDive
    );
    this.surge += (wantSurge - this.surge) * (1 - Math.exp(-dt * 7.0));
    this.dive += (wantDive - this.dive) * (1 - Math.exp(-dt * 8.0));

    this.raw.scrollBoost = Math.max(0, this.raw.scrollBoost - dt * 1.1);
    this.raw.scrollDive = Math.max(0, this.raw.scrollDive - dt * 1.1);
    this.spurImpulse = Math.max(0, this.spurImpulse - dt * 1.35);
  }
}
