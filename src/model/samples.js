/* 教学场景预设图库（纯数据配置）。
   新增一张预设图：把图片放进 public/samples/，在 SAMPLES 里补一条配置即可。
   desc / focus 中的数字来自当前 yolo11n_vis.onnx 在 imgsz=320、conf=0.25、iou=0.45 下的真实推理。 */
import { assetUrl } from './layers.js';

export const DEFAULT_SAMPLE_ID = 'street';

export const SAMPLES = [
  {
    id: 'street',
    file: 'street.jpg',
    title: '街景骑行',
    tag: '双目标 · P5 粗网格',
    desc: '320 分辨率下检出 2 个目标：bicycle 90.0%、person 80.8%，两个框都命中 P5 大步长网格。',
    focus: '观察两个中大型目标共享 P5 粗网格时的锚点位置与近似感受野。',
  },
  {
    id: 'bus',
    file: 'bus.jpg',
    title: '公交与行人',
    tag: '多尺度 · P3/P4/P5 全覆盖',
    desc: '320 分辨率下检出 5 个目标：bus 84.6%，person 84.3% / 80.9% / 78.0% / 28.9%，命中 P5×1、P4×3、P3×1。',
    focus: '对比大巴、近处行人与远处低置信小目标分别由 P5、P4、P3 负责的尺度分工。',
  },
  {
    id: 'zidane',
    file: 'zidane.jpg',
    title: '人物近景',
    tag: '同类多尺度 · P4/P5',
    desc: '320 分辨率下检出 3 个 person：87.5% 与 85.8% 命中 P5，32.8% 命中 P4。',
    focus: '比较同一类别在不同尺度上的置信度差异，并回溯右侧低置信框的传播路径。',
  },
];

export function getSampleById(id) {
  return SAMPLES.find((sample) => sample.id === id) || null;
}

export function sampleUrl(sample) {
  const file = typeof sample === 'string' ? sample : sample && sample.file;
  if (!file) throw new Error('未知的教学场景');
  return assetUrl('samples/' + file);
}
