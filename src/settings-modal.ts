import type { BodyTypeSetting } from './character';

export type QualityPreset = 'low' | 'balanced' | 'high';

export interface QualityPresetConfig {
    shadowResolution: number;
    bumpinessScale: number;
    maxLitLamps: number;
    fireflyCount: number;
    lampHaloEnabled: boolean;
}

/** 画质预设参数表：联动阴影分辨率、法线强度、最大发光路灯数与夜晚氛围特效。 */
export const QUALITY_PRESETS: Record<QualityPreset, QualityPresetConfig> = {
    low: {
        shadowResolution: 1024,
        bumpinessScale: 0.55,
        maxLitLamps: 4,
        fireflyCount: 0,
        lampHaloEnabled: false,
    },
    balanced: {
        shadowResolution: 2048,
        bumpinessScale: 1.0,
        maxLitLamps: 10,
        fireflyCount: 26,
        lampHaloEnabled: true,
    },
    high: {
        shadowResolution: 4096,
        bumpinessScale: 1.35,
        maxLitLamps: 16,
        fireflyCount: 42,
        lampHaloEnabled: true,
    },
};

export interface GameSettings {
    shadows: boolean;
    quality: QualityPreset;
    showFps: boolean;
    spectateSpeed: number;
    spectateAutoStyle: boolean;
    defaultSize: number;
    elevation: number;
    bodyType: BodyTypeSetting;
}

export interface SettingsModalCallbacks {
    onChange: (settings: GameSettings) => void;
    onClose: () => void;
}

/** In-session settings modal opened by clicking the 3D toolbox on the start screen. */
export class SettingsModal {
    private readonly backdrop: HTMLDivElement;
    private settings: GameSettings;
    private readonly callbacks: SettingsModalCallbacks;
    private readonly bodyTypeSelect: HTMLSelectElement;
    private readonly qualitySelect: HTMLSelectElement;
    private readonly showFpsInput: HTMLInputElement;

    constructor(initial: GameSettings, callbacks: SettingsModalCallbacks) {
        this.settings = { ...initial };
        this.callbacks = callbacks;

        this.backdrop = document.createElement('div');
        this.backdrop.id = 'settings-modal';
        this.backdrop.innerHTML = `
            <div class="settings-card" role="dialog" aria-modal="true" aria-label="游戏设置">
                <div class="settings-header">
                    <div class="settings-title-wrap">
                        <span class="settings-icon">🧰</span>
                        <div>
                            <h2 class="settings-title">工具箱设置</h2>
                            <p class="settings-sub">本次游玩有效（暂不支持本地存档）</p>
                        </div>
                    </div>
                    <button type="button" class="settings-close" aria-label="关闭">✕</button>
                </div>

                <div class="settings-body">
                    <label class="settings-row">
                        <span class="settings-label">
                            <strong>实时阴影</strong>
                            <small>关闭可提升低配设备帧率</small>
                        </span>
                        <input type="checkbox" data-key="shadows" ${initial.shadows ? 'checked' : ''} />
                    </label>

                    <div class="settings-row">
                        <span class="settings-label">
                            <strong>画质预设</strong>
                            <small>联动阴影分辨率、法线强度、发光路灯数与夜晚萤火虫</small>
                        </span>
                        <select data-key="quality" class="settings-select">
                            <option value="low" ${initial.quality === 'low' ? 'selected' : ''}>流畅</option>
                            <option value="balanced" ${initial.quality === 'balanced' ? 'selected' : ''}>均衡</option>
                            <option value="high" ${initial.quality === 'high' ? 'selected' : ''}>精致</option>
                        </select>
                    </div>

                    <label class="settings-row">
                        <span class="settings-label">
                            <strong>显示帧率 (FPS)</strong>
                            <small>在画面右上角实时显示当前 FPS</small>
                        </span>
                        <input type="checkbox" data-key="showFps" ${initial.showFps ? 'checked' : ''} />
                    </label>

                    <label class="settings-row">
                        <span class="settings-label">
                            <strong>观战自动换肤</strong>
                            <small>每关自动随机迷宫样式与小人外观</small>
                        </span>
                        <input type="checkbox" data-key="spectateAutoStyle" ${initial.spectateAutoStyle ? 'checked' : ''} />
                    </label>

                    <div class="settings-row">
                        <span class="settings-label">
                            <strong>观战闯关速度</strong>
                            <small>AI 小人在观战模式下的移动倍率</small>
                        </span>
                        <select data-key="spectateSpeed" class="settings-select">
                            <option value="1" ${initial.spectateSpeed === 1 ? 'selected' : ''}>正常 (1.0×)</option>
                            <option value="1.5" ${initial.spectateSpeed === 1.5 ? 'selected' : ''}>快速 (1.5×)</option>
                            <option value="2.2" ${initial.spectateSpeed === 2.2 ? 'selected' : ''}>极速 (2.2×)</option>
                        </select>
                    </div>

                    <div class="settings-row">
                        <span class="settings-label">
                            <strong>默认迷宫尺寸</strong>
                            <small>推开门进入迷宫时的初始大小</small>
                        </span>
                        <select data-key="defaultSize" class="settings-select">
                            <option value="13" ${initial.defaultSize === 13 ? 'selected' : ''}>简单 · 13×13</option>
                            <option value="19" ${initial.defaultSize === 19 ? 'selected' : ''}>中等 · 19×19</option>
                            <option value="32" ${initial.defaultSize === 32 ? 'selected' : ''}>较大 · 32×32</option>
                            <option value="64" ${initial.defaultSize === 64 ? 'selected' : ''}>复杂 · 64×64</option>
                        </select>
                    </div>

                    <div class="settings-row">
                        <span class="settings-label">
                            <strong>小人体态</strong>
                            <small>默认随 HEX 种子决定，也可手动覆盖</small>
                        </span>
                        <select data-key="bodyType" class="settings-select">
                            <option value="auto" ${initial.bodyType === 'auto' ? 'selected' : ''}>跟随种子 (默认)</option>
                            <option value="normal" ${initial.bodyType === 'normal' ? 'selected' : ''}>普通人</option>
                            <option value="tall" ${initial.bodyType === 'tall' ? 'selected' : ''}>高个子</option>
                            <option value="scientist" ${initial.bodyType === 'scientist' ? 'selected' : ''}>科学家</option>
                        </select>
                    </div>

                    <div class="settings-row">
                        <span class="settings-label">
                            <strong>默认俯仰视角</strong>
                            <small>迷宫俯瞰/跟随高度 (<span data-elev-val>${initial.elevation}°</span>)</small>
                        </span>
                        <input
                            type="range"
                            data-key="elevation"
                            class="settings-range"
                            min="20"
                            max="80"
                            step="2"
                            value="${initial.elevation}"
                        />
                    </div>
                </div>

                <div class="settings-footer">
                    <span class="settings-note">提示：游戏中随时可用中键拖拽调整俯仰角</span>
                    <button type="button" class="settings-done">完成</button>
                </div>
            </div>
        `;

        const closeBtn = this.backdrop.querySelector('.settings-close') as HTMLButtonElement;
        const doneBtn = this.backdrop.querySelector('.settings-done') as HTMLButtonElement;
        const close = () => this.close();

        closeBtn.addEventListener('click', close);
        doneBtn.addEventListener('click', close);
        this.backdrop.addEventListener('click', (event) => {
            if (event.target === this.backdrop) close();
        });

        const shadowsInput = this.backdrop.querySelector('input[data-key="shadows"]') as HTMLInputElement;
        shadowsInput.addEventListener('change', () => {
            this.settings.shadows = shadowsInput.checked;
            this.callbacks.onChange({ ...this.settings });
        });

        this.qualitySelect = this.backdrop.querySelector('select[data-key="quality"]') as HTMLSelectElement;
        this.qualitySelect.addEventListener('change', () => {
            this.settings.quality = this.qualitySelect.value as QualityPreset;
            this.callbacks.onChange({ ...this.settings });
        });

        this.showFpsInput = this.backdrop.querySelector('input[data-key="showFps"]') as HTMLInputElement;
        this.showFpsInput.addEventListener('change', () => {
            this.settings.showFps = this.showFpsInput.checked;
            this.callbacks.onChange({ ...this.settings });
        });

        const autoStyleInput = this.backdrop.querySelector('input[data-key="spectateAutoStyle"]') as HTMLInputElement;
        autoStyleInput.addEventListener('change', () => {
            this.settings.spectateAutoStyle = autoStyleInput.checked;
            this.callbacks.onChange({ ...this.settings });
        });

        const speedSelect = this.backdrop.querySelector('select[data-key="spectateSpeed"]') as HTMLSelectElement;
        speedSelect.addEventListener('change', () => {
            this.settings.spectateSpeed = Number(speedSelect.value);
            this.callbacks.onChange({ ...this.settings });
        });

        const sizeSelect = this.backdrop.querySelector('select[data-key="defaultSize"]') as HTMLSelectElement;
        sizeSelect.addEventListener('change', () => {
            this.settings.defaultSize = Number(sizeSelect.value);
            this.callbacks.onChange({ ...this.settings });
        });

        this.bodyTypeSelect = this.backdrop.querySelector('select[data-key="bodyType"]') as HTMLSelectElement;
        this.bodyTypeSelect.addEventListener('change', () => {
            this.settings.bodyType = this.bodyTypeSelect.value as BodyTypeSetting;
            this.callbacks.onChange({ ...this.settings });
        });

        const elevRange = this.backdrop.querySelector('input[data-key="elevation"]') as HTMLInputElement;
        const elevVal = this.backdrop.querySelector('[data-elev-val]') as HTMLSpanElement;
        elevRange.addEventListener('input', () => {
            this.settings.elevation = Number(elevRange.value);
            elevVal.textContent = `${this.settings.elevation}°`;
            this.callbacks.onChange({ ...this.settings });
        });

        document.body.appendChild(this.backdrop);
    }

    sync(next: GameSettings) {
        this.settings = { ...next };
        this.qualitySelect.value = next.quality;
        this.bodyTypeSelect.value = next.bodyType;
        this.showFpsInput.checked = next.showFps;
    }

    get isOpen(): boolean {
        return this.backdrop.classList.contains('is-open');
    }

    open() {
        this.backdrop.classList.add('is-open');
    }

    close() {
        if (!this.isOpen) return;
        this.backdrop.classList.remove('is-open');
        this.callbacks.onClose();
    }
}
