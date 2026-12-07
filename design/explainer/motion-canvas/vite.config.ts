import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';

// Both Motion Canvas server plugins ship as CommonJS with a default export.
const require = createRequire(import.meta.url);
const motionCanvas = require('@motion-canvas/vite-plugin').default;
const ffmpeg = require('@motion-canvas/ffmpeg').default;

export default defineConfig({
  plugins: [motionCanvas({project: './src/project.ts', output: fileURLToPath(new URL('./output', import.meta.url))}), ffmpeg()],
  server: {host: '127.0.0.1', port: 9014, strictPort: true},
});
