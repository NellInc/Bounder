import {Renderer, RendererResult, Vector2} from '@motion-canvas/core';
import project from './project.ts?project';

// The Vite project's ?project transform returns an awaited editorBootstrap
// Project during serve, including FFmpeg's HMR-backed export bridge.
declare global {
  interface Window {
    renderGuardian: () => Promise<{
      success: true;
      result: number;
      lastFrame: number;
      name: string;
      fps: number;
      range: [number, number];
      warnings: string[];
    }>;
  }
}

let rendering = false;
window.renderGuardian = async () => {
  if (rendering) throw new Error('A Guardian render is already running.');
  rendering = true;
  const renderer = new Renderer(project);
  const errors: string[] = [];
  const warnings: string[] = [];
  let result: RendererResult | null = null;
  let lastFrame = 0;
  const onLog = (entry: {level?: string; message: string}) => {
    if (entry.level === 'error') errors.push(entry.message);
    if (entry.level === 'warn') warnings.push(entry.message);
  };
  const onFinish = (value: RendererResult) => {result = value;};
  const onFrame = (frame: number) => {lastFrame = frame;};
  project.logger.onLogged.subscribe(onLog);
  renderer.onFinished.subscribe(onFinish);
  renderer.onFrameChanged.subscribe(onFrame);
  const settings = {
    ...project.meta.getFullRenderingSettings(),
    name: 'guardian-local',
    size: new Vector2(1920, 1080),
    fps: 30,
    range: [0, 12] as [number, number],
    resolutionScale: 1,
    colorSpace: 'srgb' as const,
    background: '#11130f',
    exporter: {
      name: '@motion-canvas/ffmpeg',
      options: {fastStart: true, includeAudio: false},
    },
  };
  try {
    document.querySelector('#status')!.textContent = 'Rendering Guardian…';
    await renderer.render(settings);
    // render() resolves even on exporter failure. onFinished is authoritative.
    if (result !== RendererResult.Success || errors.length) {
      throw new Error(`Motion Canvas render failed (${result}): ${errors.join('; ')}`);
    }
    document.querySelector('#status')!.textContent = 'Guardian render completed.';
    return {success: true, result, lastFrame, name: settings.name,
      fps: settings.fps, range: settings.range, warnings};
  } finally {
    project.logger.onLogged.unsubscribe(onLog);
    renderer.onFinished.unsubscribe(onFinish);
    renderer.onFrameChanged.unsubscribe(onFrame);
    rendering = false;
  }
};
