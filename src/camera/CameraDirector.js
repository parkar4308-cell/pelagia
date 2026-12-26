import * as THREE from 'three';

const CAMERA_MODES = ['chase', 'shoulder', 'vista', 'crest'];

/**
 * Manages 4 cinematic gameplay cameras, the intimate Caretaking camera,
 * and the full Photo Mode free-orbit studio camera (mouse + touch pinch).
 */
export class CameraDirector {
  constructor(camera, canvas) {
    this.camera = camera;
    this.canvas = canvas;
    this.modeIndex = 0;
    this.caretakeActive = false;
    this.photoMode = false;

    this.currentPos = new THREE.Vector3(0, 16, 36);
    this.currentLook = new THREE.Vector3(0, 4, -20);
    this.currentFov = 58;
    this.trauma = 0;

    // Photo Mode Orbit state
    this.orbitYaw = 0.55;
    this.orbitPitch = 0.24;
    this.orbitDist = 38;
    this.photoFov = 58;
    this.photoRoll = 0;
    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
    this._pinchDist = null;

    this._desiredPos = new THREE.Vector3();
    this._desiredLook = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._tmp = new THREE.Vector3();

    this._bindPhotoOrbit();
  }

  _bindPhotoOrbit() {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.photoMode) return;
      this._dragging = true;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.photoMode || !this._dragging) return;
      const dx = e.clientX - this._lastX;
      const dy = e.clientY - this._lastY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      this.orbitYaw -= dx * 0.006;
      this.orbitPitch = Math.max(-0.55, Math.min(1.25, this.orbitPitch + dy * 0.006));
    });
    window.addEventListener('pointerup', () => {
      this._dragging = false;
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.photoMode) return;
        this.orbitDist = Math.max(12, Math.min(130, this.orbitDist + e.deltaY * 0.05));
      },
      { passive: true }
    );
    this.canvas.addEventListener(
      'touchmove',
      (e) => {
        if (!this.photoMode) return;
        if (e.touches.length === 2) {
          const d = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          if (this._pinchDist !== null) {
            this.orbitDist = Math.max(12, Math.min(130, this.orbitDist + (this._pinchDist - d) * 0.14));
          }
          this._pinchDist = d;
        }
      },
      { passive: true }
    );
    this.canvas.addEventListener('touchend', () => {
      this._pinchDist = null;
    });
  }

  cycleMode() {
    this.modeIndex = (this.modeIndex + 1) % CAMERA_MODES.length;
    return CAMERA_MODES[this.modeIndex];
  }

  setPhotoMode(active, leviathanPos, yaw) {
    this.photoMode = active;
    if (active) {
      this.orbitYaw = yaw + 0.65;
      this.orbitPitch = 0.22;
      this.orbitDist = 36;
      this.photoFov = this.camera.fov;
      this.photoRoll = 0;
    } else {
      this.camera.rotation.z = 0;
    }
  }

  addTrauma(amount) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  update(dt, physics, isTitleScreen, time, focusTarget = null) {
    const pos = physics.position;
    this.trauma = Math.max(0, this.trauma - Math.max(0, dt || 0) * 1.8);

    if (this.photoMode) {
      const cp = Math.cos(this.orbitPitch);
      this._desiredPos.set(
        pos.x + Math.sin(this.orbitYaw) * cp * this.orbitDist,
        pos.y + Math.sin(this.orbitPitch) * this.orbitDist + 3,
        pos.z + Math.cos(this.orbitYaw) * cp * this.orbitDist
      );
      this.currentPos.lerp(this._desiredPos, 0.25);
      this.camera.position.copy(this.currentPos);
      this.camera.lookAt(pos.x, pos.y + 1.2, pos.z - 2);
      if (Math.abs(this.photoRoll) > 0.01) {
        this.camera.rotateZ(THREE.MathUtils.degToRad(this.photoRoll));
      }
      this.camera.fov = this.photoFov;
      this.camera.updateProjectionMatrix();
      return;
    }

    this._forward.set(-Math.sin(physics.yaw), 0, -Math.cos(physics.yaw));
    this._right.set(Math.cos(physics.yaw), 0, -Math.sin(physics.yaw));

    if (isTitleScreen) {
      // Sweeping heroic vista showing Tulkun bow, wings, giant ringed planet & clouds
      const sway = Math.sin(time * 0.16) * 0.42;
      this._desiredPos
        .copy(pos)
        .addScaledVector(this._right, 19 + Math.sin(time * 0.22) * 5)
        .addScaledVector(this._forward, -26 + sway * 10);
      this._desiredPos.y = Math.max(pos.y + 11.5, 11.5);
      this._desiredLook.copy(pos).addScaledVector(this._forward, 8);
      this._desiredLook.y = pos.y + 4.5;
      this.currentFov += (56 - this.currentFov) * Math.min(1, dt * 3);
    } else if (this.caretakeActive) {
      // Intimate Hogwarts-Legacy style portrait orbiting forward around the Tulkun bow & eyes!
      this._desiredPos
        .copy(pos)
        .addScaledVector(this._forward, 15.5)
        .addScaledVector(this._right, 11.5);
      this._desiredPos.y = pos.y + 5.8;
      this._desiredLook.copy(pos).addScaledVector(this._forward, 5.2);
      this._desiredLook.y = pos.y + 1.6;
      this.currentFov += (48 - this.currentFov) * Math.min(1, dt * 4);
    } else {
      const mode = CAMERA_MODES[this.modeIndex];
      const cavPull = physics.cavitationLevel * 9.5;
      let targetFov = 58 + Math.min(16, physics.speed * 0.22) + physics.cavitationLevel * 14;

      if (mode === 'chase') {
        const backDist = 30 + (physics.state === 'SKY_SOAR' ? 9 : 0) + cavPull;
        const heightOff = physics.state === 'DEEP_DIVE' ? 5.2 : 10.5;
        this._desiredPos.copy(pos).addScaledVector(this._forward, -backDist);
        this._desiredPos.y += heightOff;
        this._desiredLook.copy(pos).addScaledVector(this._forward, 18);
        this._desiredLook.y += physics.state === 'DEEP_DIVE' ? physics.pitch * 12 : 2.2;

        if (focusTarget) {
          this._tmp.set(focusTarget.x, focusTarget.y, focusTarget.z);
          if (pos.distanceTo(this._tmp) < 165) {
            this._desiredLook.lerp(this._tmp, 0.14);
            targetFov += 4;
          }
        }
      } else if (mode === 'shoulder') {
        // Close Dune-style Maker Hook over-the-shoulder view!
        this._desiredPos
          .copy(pos)
          .addScaledVector(this._forward, -6.5)
          .addScaledVector(this._right, 3.6);
        this._desiredPos.y += 6.2;
        this._desiredLook.copy(pos).addScaledVector(this._forward, 26);
        this._desiredLook.y += 1.6;
        targetFov = 66 + physics.cavitationLevel * 10;
      } else if (mode === 'vista') {
        // Wide Avengers/Pandora sweeping cinematic profile
        this._desiredPos
          .copy(pos)
          .addScaledVector(this._right, 38)
          .addScaledVector(this._forward, -20);
        this._desiredPos.y += 14;
        this._desiredLook.copy(pos).addScaledVector(this._forward, 4);
        targetFov = 52;
      } else {
        // First-person bow crest riding view right above the Tulkun horn!
        this._desiredPos.copy(pos).addScaledVector(this._forward, 3.2);
        this._desiredPos.y += 4.35;
        this._desiredLook.copy(pos).addScaledVector(this._forward, 45);
        this._desiredLook.y += physics.pitch * 26 + 1.2;
        targetFov = 74 + physics.cavitationLevel * 12;
      }

      this.currentFov += (targetFov - this.currentFov) * Math.min(1, dt * 3.5);
    }

    const posSmooth = 1.0 - Math.exp(-dt * (this.modeIndex === 3 ? 14.0 : 5.2));
    this.currentPos.lerp(this._desiredPos, posSmooth);
    this.currentLook.lerp(this._desiredLook, 1.0 - Math.exp(-dt * 7.2));

    this.camera.position.copy(this.currentPos);
    const shake = this.trauma * this.trauma;
    if (shake > 0.0001) {
      const t = time || 0;
      this.camera.position.x +=
        (Math.sin(t * 27.3) * 0.55 + Math.sin(t * 53.7 + 1.3) * 0.3 + Math.sin(t * 89.1 + 2.7) * 0.15) *
        1.65 *
        shake;
      this.camera.position.y +=
        (Math.sin(t * 31.9 + 0.7) * 0.55 + Math.sin(t * 61.3 + 2.1) * 0.3 + Math.sin(t * 97.7 + 0.4) * 0.15) *
        1.35 *
        shake;
      this.camera.position.z +=
        (Math.sin(t * 23.1 + 1.9) * 0.5 + Math.sin(t * 47.9 + 3.4) * 0.35 + Math.sin(t * 79.3 + 0.9) * 0.15) *
        0.95 *
        shake;
      this.camera.lookAt(this.currentLook);
      const roll =
        (Math.sin(t * 19.7 + 0.5) * 0.65 + Math.sin(t * 41.3 + 1.8) * 0.35) * 0.048 * shake;
      this.camera.rotateZ(roll);
    } else {
      this.camera.lookAt(this.currentLook);
    }

    this.camera.fov = this.currentFov;
    this.camera.updateProjectionMatrix();
  }

  shiftOrigin(dx, dz) {
    this.currentPos.x -= dx;
    this.currentPos.z -= dz;
    this.currentLook.x -= dx;
    this.currentLook.z -= dz;
  }
}
