/**
 * Prévia do carro no menu: o modelo girando devagar num canvas próprio, com a mesma luz e o mesmo
 * tom do jogo. Só desenha enquanto o menu está aberto.
 */

import type { Object3D } from 'three';
import {
  ACESFilmicToneMapping,
  Box3,
  CircleGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';

export class CarPreview {
  private readonly _renderer: WebGLRenderer;
  private readonly _scene = new Scene();
  private readonly _camera = new PerspectiveCamera(30, 2, 0.1, 50);
  private readonly _turntable = new Group();
  private _model: Object3D | null = null;
  private _running = false;
  private _last = 0;

  constructor(private readonly _canvas: HTMLCanvasElement) {
    this._renderer = new WebGLRenderer({ canvas: _canvas, antialias: true, alpha: true });
    this._renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this._renderer.toneMapping = ACESFilmicToneMapping;

    this._scene.add(new HemisphereLight(0xc8d8e8, 0x3a4050, 3));
    const sun = new DirectionalLight(0xfff4e0, 2.6);

    sun.position.set(3, 5, 4);
    this._scene.add(sun);

    // Um disco escuro sob o carro, como um palco.
    const floor = new Mesh(new CircleGeometry(1.25, 40), new MeshStandardMaterial({ color: 0x2a3150, roughness: 0.9 }));

    floor.rotation.x = -Math.PI / 2;
    this._scene.add(floor, this._turntable);

    this._camera.position.set(1.95, 0.95, 1.95);
    this._camera.lookAt(0, 0.22, 0);
  }

  /** Mostra outro carro (uma cópia, na mesma escala do jogo). */
  public show(source: Object3D): void {
    if (this._model) this._turntable.remove(this._model);
    const model = source.clone();

    model.scale.setScalar(0.5);
    // Centraliza pelo tamanho do modelo, para o giro ser em volta do meio do carro.
    const box = new Box3().setFromObject(model);
    const center = box.getCenter(new Vector3());

    model.position.set(-center.x, 0, -center.z);
    this._turntable.add(model);
    this._model = model;
    if (!this._running) this._draw();
  }

  public setRunning(running: boolean): void {
    if (running === this._running) return;
    this._running = running;
    if (running) {
      this._last = performance.now();
      requestAnimationFrame(this._tick);
    }
  }

  private readonly _tick = (now: number): void => {
    if (!this._running) return;
    const dt = Math.min((now - this._last) / 1000, 0.1);

    this._last = now;
    this._turntable.rotation.y += dt * 0.7;
    this._draw();
    requestAnimationFrame(this._tick);
  };

  private _draw(): void {
    const w = this._canvas.clientWidth || 280;
    const h = this._canvas.clientHeight || 150;

    if (this._canvas.width !== Math.round(w * this._renderer.getPixelRatio())) {
      this._renderer.setSize(w, h, false);
      this._camera.aspect = w / h;
      this._camera.updateProjectionMatrix();
    }
    this._renderer.render(this._scene, this._camera);
  }
}
