import './style.css';
import GUI from 'lil-gui';

const video = document.getElementById('webcam');
const canvas = document.getElementById('renderCanvas');
const ctx = canvas.getContext('2d');

const sampleCanvas = document.createElement('canvas');
const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });

const settings = {
  columns: 80,
  dotsPerColumn: 100,
  dotSize: 1.5,
  sensitivity: 3.0,
  baseSpacing: 0.2,
  brightnessScale: 1.5,
  contrast: 1.5,
  color: '#ffffff',
  animate: true,
  smoothing: 0.7,
  vMargin: 0.05,
  hMargin: 0.05,
  fit: 'cover',
  motionBlur: 0.4,
  chromaticAberration: 1.5,
};

const gui = new GUI({ title: 'Polydot Controls' });
const fGrid = gui.addFolder('Grid Geometry');
fGrid.add(settings, 'columns', 20, 200, 1).name('Columns').onChange(() => initDots());
fGrid.add(settings, 'dotsPerColumn', 20, 300, 1).name('Dots per Column').onChange(() => initDots());
fGrid.add(settings, 'dotSize', 0.5, 5).name('Dot Size');

const fImage = gui.addFolder('Image Processing');
fImage.add(settings, 'sensitivity', 0, 15).name('Clustering');
fImage.add(settings, 'baseSpacing', 0.01, 1.0).name('Min Spacing');
fImage.add(settings, 'brightnessScale', 0.1, 5.0).name('Brightness');
fImage.add(settings, 'contrast', 0, 4).name('Contrast');

const fMotion = gui.addFolder('Motion & FX');
fMotion.add(settings, 'smoothing', 0, 0.99).name('Smoothing');
fMotion.add(settings, 'motionBlur', 0, 1).name('Motion Blur');
fMotion.add(settings, 'chromaticAberration', 0, 10).name('Chromatic Ab.');

const fLayout = gui.addFolder('Layout');
fLayout.add(settings, 'vMargin', 0, 0.4).name('V-Margin');
fLayout.add(settings, 'hMargin', 0, 0.4).name('H-Margin');
fLayout.add(settings, 'fit', ['cover', 'contain']).name('Fit Mode');
fLayout.addColor(settings, 'color').name('Dot Color');

let dotPositions = [];
let columnWeights = [];

function initDots() {
  dotPositions = [];
  columnWeights = [];
  const height = window.innerHeight;
  const vMargin = height * settings.vMargin;
  const availableHeight = height - vMargin * 2;
  
  for (let i = 0; i < settings.columns; i++) {
    const col = new Float32Array(settings.dotsPerColumn);
    for (let j = 0; j < settings.dotsPerColumn; j++) {
      col[j] = vMargin + (j / (settings.dotsPerColumn - 1)) * availableHeight;
    }
    dotPositions[i] = col;
  }
}

async function setupWebcam() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ 
      video: { width: { ideal: 1280 }, height: { ideal: 720 } } 
    });
    video.srcObject = stream;
    video.onloadedmetadata = () => {
      video.play();
      resize();
      initDots();
      requestAnimationFrame(render);
    };
  } catch (err) {
    console.error('Error accessing webcam:', err);
    ctx.fillStyle = 'white';
    ctx.font = '20px Inter';
    ctx.textAlign = 'center';
    ctx.fillText('Webcam access denied.', canvas.width / 2, canvas.height / 2);
  }
}

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  
  if (video.videoWidth) {
    const videoAspect = video.videoWidth / video.videoHeight;
    sampleCanvas.width = 160;
    sampleCanvas.height = Math.max(120, Math.floor(160 / videoAspect));
  }
}

window.addEventListener('resize', () => {
  resize();
  initDots();
});

function getLuminance(r, g, b) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function render() {
  if (!settings.animate) {
    requestAnimationFrame(render);
    return;
  }

  // Motion Blur: Semi-transparent clear
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = `rgba(0, 0, 0, ${1.0 - settings.motionBlur * 0.9})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (video.readyState === video.HAVE_ENOUGH_DATA) {
    if (sampleCanvas.height === 0 && video.videoHeight > 0) resize();

    const videoAspect = video.videoWidth / video.videoHeight;
    const screenAspect = canvas.width / canvas.height;
    
    let drawWidth, drawHeight, offsetX, offsetY;
    if (settings.fit === 'cover') {
      if (screenAspect > videoAspect) {
        drawWidth = canvas.width; drawHeight = canvas.width / videoAspect;
      } else {
        drawHeight = canvas.height; drawWidth = canvas.height * videoAspect;
      }
    } else {
      if (screenAspect > videoAspect) {
        drawHeight = canvas.height; drawWidth = canvas.height * videoAspect;
      } else {
        drawWidth = canvas.width; drawHeight = canvas.width / videoAspect;
      }
    }
    
    drawWidth *= (1.0 - settings.hMargin * 2);
    drawHeight *= (1.0 - settings.vMargin * 2);
    offsetX = (canvas.width - drawWidth) / 2;
    offsetY = (canvas.height - drawHeight) / 2;

    sampleCtx.drawImage(video, 0, 0, sampleCanvas.width, sampleCanvas.height);
    const imageData = sampleCtx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height);
    const data = imageData.data;

    const colStep = drawWidth / settings.columns;
    const samplePoints = sampleCanvas.height;

    // We'll prepare all final positions first for CA
    const finalPositions = [];

    for (let i = 0; i < settings.columns; i++) {
      const mirroredI = settings.columns - 1 - i;
      const sampleX = Math.min(sampleCanvas.width - 1, Math.floor((mirroredI / settings.columns) * sampleCanvas.width));

      const targetWeights = new Float32Array(samplePoints);
      for (let j = 0; j < samplePoints; j++) {
        const idx = (j * sampleCanvas.width + sampleX) * 4;
        let b = getLuminance(data[idx], data[idx + 1], data[idx + 2]);
        b = (b - 0.5) * settings.contrast + 0.5;
        b = Math.max(0, b * settings.brightnessScale);
        targetWeights[j] = Math.max(0.001, settings.baseSpacing + (b * settings.sensitivity));
      }

      if (!columnWeights[i]) columnWeights[i] = new Float32Array(targetWeights);
      else {
        const wSmooth = 1.0 - settings.smoothing * 0.5;
        for (let j = 0; j < samplePoints; j++) columnWeights[i][j] += (targetWeights[j] - columnWeights[i][j]) * wSmooth;
      }

      const activeWeights = columnWeights[i];
      let totalWeight = 0;
      const prefixSums = new Float32Array(samplePoints);
      for (let j = 0; j < samplePoints; j++) { totalWeight += activeWeights[j]; prefixSums[j] = totalWeight; }

      const colPositions = new Float32Array(settings.dotsPerColumn);
      for (let d = 0; d < settings.dotsPerColumn; d++) {
        const targetWeightVal = ((d + 0.5) / settings.dotsPerColumn) * totalWeight;
        let low = 0, high = samplePoints - 1, weightIdx = samplePoints - 1;
        while (low <= high) {
          let mid = (low + high) >>> 1;
          if (prefixSums[mid] < targetWeightVal) low = mid + 1;
          else { weightIdx = mid; high = mid - 1; }
        }
        const prevSum = weightIdx > 0 ? prefixSums[weightIdx - 1] : 0;
        const currentWeight = activeWeights[weightIdx];
        const fraction = currentWeight > 0 ? (targetWeightVal - prevSum) / currentWeight : 0;
        const smoothIdx = weightIdx + fraction;
        const targetY = offsetY + (smoothIdx / samplePoints) * drawHeight;
        
        const ease = 1.0 - settings.smoothing;
        if (!dotPositions[i]) dotPositions[i] = new Float32Array(settings.dotsPerColumn);
        dotPositions[i][d] += (targetY - dotPositions[i][d]) * ease;
        colPositions[d] = dotPositions[i][d];
      }
      finalPositions.push(colPositions);
    }

    // Draw pass
    if (settings.chromaticAberration > 0) {
      ctx.globalCompositeOperation = 'screen';
      const colors = ['#ff0000', '#00ff00', '#0000ff'];
      const offsets = [-settings.chromaticAberration, 0, settings.chromaticAberration];
      
      colors.forEach((color, cIdx) => {
        ctx.fillStyle = color;
        const off = offsets[cIdx];
        for (let i = 0; i < settings.columns; i++) {
          const x = offsetX + (i + 0.5) * colStep + off;
          for (let d = 0; d < settings.dotsPerColumn; d++) {
            const y = finalPositions[i][d];
            ctx.beginPath();
            ctx.arc(x, y, settings.dotSize, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      });
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = settings.color;
      for (let i = 0; i < settings.columns; i++) {
        const x = offsetX + (i + 0.5) * colStep;
        for (let d = 0; d < settings.dotsPerColumn; d++) {
          const y = finalPositions[i][d];
          ctx.beginPath();
          ctx.arc(x, y, settings.dotSize, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  requestAnimationFrame(render);
}

setupWebcam();
resize();
render();
initDots();
