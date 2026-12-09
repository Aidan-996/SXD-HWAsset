'use strict';
/* ==================================================================
 *  扩展功能前端：扫码入库 / 资料卡 / 领用借用单 / 操作日志 / 用户
 * ================================================================== */

/* ---------------------------- 通用弹层 ---------------------------- */
function openSheet(opt) {
  closeSheet();
  const wrap = document.createElement('div');
  wrap.id = 'sheetLayer';
  wrap.className = 'modal';
  wrap.innerHTML = `
    <div class="modal-mask" data-sheet-close></div>
    <div class="modal-card" style="max-width:${opt.maxWidth || '560px'}">
      <div class="modal-head">
        <div><h3>${esc(opt.title || '')}</h3><p>${esc(opt.sub || '')}</p></div>
        <button class="icon-btn" data-sheet-close title="关闭">✕</button>
      </div>
      <div class="modal-body">${opt.body || ''}</div>
      <div class="modal-foot">${opt.foot || '<button class="btn" data-sheet-close>关闭</button>'}</div>
    </div>`;
  document.body.appendChild(wrap);
  wrap.querySelectorAll('[data-sheet-close]').forEach((el) => el.addEventListener('click', closeSheet));
  if (opt.onMount) opt.onMount(wrap);
  return wrap;
}
function closeSheet() {
  const el = document.getElementById('sheetLayer');
  if (el) el.remove();
}

/* ---------------------------- 扫码能力 ---------------------------- */
const Scanner = {
  reader: null,
  stream: null,
  video: null,
  running: false,

  hasCamera() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext);
  },

  async start(videoEl, onCode, onErr) {
    if (!this.hasCamera()) {
      if (onErr) onErr('当前是 http 局域网访问，手机浏览器不允许网页调用摄像头。请改用「拍照识别」，或用手机相机/微信扫一扫。');
      return false;
    }
    try {
      this.reader = this.reader || new ZXing.BrowserMultiFormatReader();
      this.video = videoEl;
      await this.reader.decodeFromVideoDevice(null, videoEl, (result, err) => {
        if (result) onCode(result.getText(), result.getBarcodeFormat && result.getBarcodeFormat());
      });
      this.running = true;
      return true;
    } catch (e) {
      if (onErr) onErr('无法打开摄像头：' + (e.message || e));
      return false;
    }
  },

  stop() {
    try { if (this.reader) this.reader.reset(); } catch (_) {}
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
    this.running = false;
  },

  async decodeFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = () => rej(new Error('图片无法读取'));
        img.src = url;
      });
      const reader = new ZXing.BrowserMultiFormatReader();
      const hints = new Map();
      hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
      hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [
        ZXing.BarcodeFormat.QR_CODE, ZXing.BarcodeFormat.CODE_128, ZXing.BarcodeFormat.CODE_39,
        ZXing.BarcodeFormat.CODE_93, ZXing.BarcodeFormat.DATA_MATRIX, ZXing.BarcodeFormat.EAN_13,
        ZXing.BarcodeFormat.EAN_8, ZXing.BarcodeFormat.ITF, ZXing.BarcodeFormat.UPC_A,
        ZXing.BarcodeFormat.PDF_417, ZXing.BarcodeFormat.AZTEC,
      ]);
      const res = await reader.decodeFromImageElement(img, hints);
      return res.getText();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    }
  },
};

/** 扫码输入卡：摄像头 / 拍照 / 手动，三通道统一回调 */
function scanCardHtml(idPrefix, tip) {
  return `
    <div class="scan-box" id="${idPrefix}Box">
      <div class="scan-stage" id="${idPrefix}Stage">
        <video id="${idPrefix}Video" playsinline muted></video>
        <div class="scan-hint" id="${idPrefix}Hint">
          <div class="scan-ico">${ico('qr', 30)}</div>
          <b>扫一扫设备上的条码 / 二维码</b>
          <span>${esc(tip || '支持厂商序列号条码、资产标签二维码')}</span>
        </div>
      </div>
      <div class="scan-actions">
        <button class="btn btn-primary btn-sm" id="${idPrefix}Cam">${ico('scan', 14)} 打开摄像头</button>
        <label class="btn btn-sm" for="${idPrefix}File">${ico('card', 14)} 拍照 / 相册</label>
        <input type="file" id="${idPrefix}File" accept="image/*" capture="environment" hidden>
        <button class="btn btn-sm" id="${idPrefix}Manual">手动输入</button>
      </div>
      <div class="scan-manual hidden" id="${idPrefix}ManualBox">
        <input id="${idPrefix}Input" placeholder="粘贴或输入条码内容 / 资产编号 / 序列号" autocomplete="off">
        <button class="btn btn-sm btn-primary" id="${idPrefix}Go">识别</button>
      </div>
      <div class="scan-note" id="${idPrefix}Note"></div>
    </div>`;
}

function bindScanCard(prefix, onCode) {
  const camBtn = $('#' + prefix + 'Cam');
  const fileInput = $('#' + prefix + 'File');
  const manualBtn = $('#' + prefix + 'Manual');
  const manualBox = $('#' + prefix + 'ManualBox');
  const input = $('#' + prefix + 'Input');
  const goBtn = $('#' + prefix + 'Go');
  const video = $('#' + prefix + 'Video');
  const hint = $('#' + prefix + 'Hint');
  const note = $('#' + prefix + 'Note');

  const say = (msg, cls) => {
    note.textContent = msg || '';
    note.className = 'scan-note ' + (cls || '');
  };

  if (camBtn) camBtn.addEventListener('click', async () => {
    if (Scanner.running) {
      Scanner.stop();
      camBtn.innerHTML = ico('scan', 14) + ' 打开摄像头';
      return;
    }
    say('正在打开摄像头…');
    const ok = await Scanner.start(video, (code) => {
      if (navigator.vibrate) navigator.vibrate(60);
      say('识别成功：' + code, 'ok');
      onCode(code);
    }, (err) => say(err, 'warn'));
    if (ok) {
      camBtn.innerHTML = ico('scan', 14) + ' 停止摄像头';
      if (hint) hint.classList.add('hidden');
      say('把条码对准摄像头，识别后会自动填入', 'ok');
    }
  });

  if (fileInput) fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    say('正在识别图片…');
    try {
      const code = await Scanner.decodeFile(f);
      say('识别成功：' + code, 'ok');
      if (navigator.vibrate) navigator.vibrate(60);
      onCode(code);
    } catch (e) {
      say('没能识别出条码，请把条码拍得更大更清晰，或改用手动输入', 'warn');
    }
    fileInput.value = '';
  });

  if (manualBtn) manualBtn.addEventListener('click', () => {
    manualBox.classList.toggle('hidden');
    if (!manualBox.classList.contains('hidden')) input.focus();
  });

  const submit = () => {
    const v = (input.value || '').trim();
    if (!v) return;
    say('已提交：' + v, 'ok');
    onCode(v);
  };
  if (goBtn) goBtn.addEventListener('click', submit);
  if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
}
