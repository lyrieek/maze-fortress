import { normalizeHex } from './hex';

export type LabPresetId =
    | 'rounded'
    | 'pill'
    | 'low_hedge'
    | 'tall_citadel'
    | 'archipelago'
    | 'glass'
    | 'graffiti'
    | 'classic';

export type LabViewAngle = 'overview' | 'isometric' | 'low';

export interface MazeLabConfig {
    presetId: LabPresetId;
    size: 9 | 13 | 19;
    /** 0 = sharp classic corners, 1 = heavily sculpted rounded corners & pillars. */
    cornerRadius: number;
    wallHeight: number;
    wallThickness: number;
    /** Extra multiplier for corner cylinder radii so joints read as bold rounded columns. */
    pillarScale: number;
    /** 0 = continuous wall, >0 = segmented dashed/perforated wall gaps. */
    wallGap: number;
    /** 0.35..1.0 wall opacity for frosted/glass showcase effects. */
    wallOpacity: number;
    /** 0 = perfect spanning tree, 1 = heavily braided loops. */
    braidRatio: number;
    /** 0 = clean walls, 1 = dense prank graffiti embedded into wall textures. */
    graffitiDensity: number;
    /** Smooth rounded cap strip/dome sitting atop walls and pillars. */
    showCaps: boolean;
    /** Gently orbit the camera around the showcase maze. */
    autoOrbit: boolean;
}

export interface LabPreset {
    id: LabPresetId;
    label: string;
    desc: string;
    config: Omit<MazeLabConfig, 'presetId' | 'size' | 'autoOrbit'>;
}

export const LAB_PRESETS: readonly LabPreset[] = [
    {
        id: 'rounded',
        label: '圆角迷宫',
        desc: '柔和圆角拐弯与圆润收边',
        config: {
            cornerRadius: 0.85,
            wallHeight: 1.15,
            wallThickness: 0.42,
            pillarScale: 1.12,
            wallGap: 0,
            wallOpacity: 1,
            braidRatio: 0.25,
            graffitiDensity: 0,
            showCaps: true,
        },
    },
    {
        id: 'pill',
        label: '胶囊廊道',
        desc: '加厚低矮胶囊质感墙体',
        config: {
            cornerRadius: 1,
            wallHeight: 0.72,
            wallThickness: 0.66,
            pillarScale: 1.06,
            wallGap: 0,
            wallOpacity: 1,
            braidRatio: 0.4,
            graffitiDensity: 0,
            showCaps: true,
        },
    },
    {
        id: 'low_hedge',
        label: '矮墙花园',
        desc: '开阔多环路的庭院矮墙',
        config: {
            cornerRadius: 0.55,
            wallHeight: 0.52,
            wallThickness: 0.38,
            pillarScale: 1.02,
            wallGap: 0.08,
            wallOpacity: 1,
            braidRatio: 0.75,
            graffitiDensity: 0,
            showCaps: true,
        },
    },
    {
        id: 'tall_citadel',
        label: '高耸要塞',
        desc: '窄厚高墙营造峡谷纵深',
        config: {
            cornerRadius: 0.35,
            wallHeight: 2.2,
            wallThickness: 0.28,
            pillarScale: 1.24,
            wallGap: 0,
            wallOpacity: 1,
            braidRatio: 0.1,
            graffitiDensity: 0,
            showCaps: false,
        },
    },
    {
        id: 'archipelago',
        label: '断墙群岛',
        desc: '间隙断墙与独立圆角柱岛',
        config: {
            cornerRadius: 0.9,
            wallHeight: 1.05,
            wallThickness: 0.34,
            pillarScale: 1.32,
            wallGap: 0.3,
            wallOpacity: 1,
            braidRatio: 0.45,
            graffitiDensity: 0,
            showCaps: true,
        },
    },
    {
        id: 'glass',
        label: '琉璃迷宫',
        desc: '轻透圆角墙体透视结构',
        config: {
            cornerRadius: 0.75,
            wallHeight: 1.35,
            wallThickness: 0.36,
            pillarScale: 1.1,
            wallGap: 0,
            wallOpacity: 0.82,
            braidRatio: 0.35,
            graffitiDensity: 0,
            showCaps: true,
        },
    },
    {
        id: 'graffiti',
        label: '涂鸦恶作剧',
        desc: '墙体随机喷绘扭曲恶作剧文字',
        config: {
            cornerRadius: 0.5,
            wallHeight: 1.45,
            wallThickness: 0.36,
            pillarScale: 1.08,
            wallGap: 0,
            wallOpacity: 1,
            braidRatio: 0.3,
            graffitiDensity: 0.65,
            showCaps: true,
        },
    },
    {
        id: 'classic',
        label: '标准直角',
        desc: '原始直角基准对照样式',
        config: {
            cornerRadius: 0,
            wallHeight: 1.25,
            wallThickness: 0.32,
            pillarScale: 1,
            wallGap: 0,
            wallOpacity: 1,
            braidRatio: 0.25,
            graffitiDensity: 0,
            showCaps: false,
        },
    },
];

export const DEFAULT_LAB_CONFIG: MazeLabConfig = {
    presetId: 'rounded',
    size: 13,
    ...LAB_PRESETS[0].config,
    autoOrbit: true,
};

export interface MazeLabPanelCallbacks {
    onChange: (config: MazeLabConfig, needsRegenerate: boolean) => void;
    onRandomLayout: () => void;
    onLayoutHexChange: (hex: string) => void;
    onRandomStyle: () => void;
    onStyleHexChange: (hex: string) => void;
    onViewAngle: (angle: LabViewAngle) => void;
    onBackToMenu: () => void;
}

interface SliderSpec {
    key:
        | 'cornerRadius'
        | 'wallHeight'
        | 'wallThickness'
        | 'pillarScale'
        | 'wallGap'
        | 'wallOpacity'
        | 'braidRatio'
        | 'graffitiDensity';
    label: string;
    min: number;
    max: number;
    step: number;
    format: (v: number) => string;
    regenerate?: boolean;
    /** When true, slider displays (1 - configValue) so 0 = opaque and higher = more transparent. */
    invertValue?: boolean;
}

const SLIDERS: readonly SliderSpec[] = [
    {
        key: 'cornerRadius',
        label: '迷宫圆角',
        min: 0,
        max: 1,
        step: 0.05,
        format: (v) => `${Math.round(v * 100)}%`,
    },
    {
        key: 'wallHeight',
        label: '墙体高度',
        min: 0.45,
        max: 2.4,
        step: 0.05,
        format: (v) => v.toFixed(2),
    },
    {
        key: 'wallThickness',
        label: '墙体厚度',
        min: 0.18,
        max: 0.78,
        step: 0.02,
        format: (v) => v.toFixed(2),
    },
    {
        key: 'pillarScale',
        label: '拐角柱倍率',
        min: 0.8,
        max: 1.4,
        step: 0.02,
        format: (v) => `${v.toFixed(2)}×`,
    },
    {
        key: 'wallGap',
        label: '断墙间隙',
        min: 0,
        max: 0.35,
        step: 0.02,
        format: (v) => `${Math.round(v * 100)}%`,
    },
    {
        key: 'wallOpacity',
        label: '墙体透明度',
        min: 0,
        max: 0.5,
        step: 0.05,
        format: (v) => `${Math.round(v * 100)}%`,
        invertValue: true,
    },
    {
        key: 'braidRatio',
        label: '死胡同打通率',
        min: 0,
        max: 1,
        step: 0.05,
        format: (v) => `${Math.round(v * 100)}%`,
        regenerate: true,
    },
    {
        key: 'graffitiDensity',
        label: '涂鸦文字密度',
        min: 0,
        max: 1,
        step: 0.05,
        format: (v) => `${Math.round(v * 100)}%`,
    },
];

function makeLabToggle(labelText: string, checked: boolean, onToggle: (val: boolean) => void) {
    const label = document.createElement('label');
    label.className = 'lab-toggle-item';
    const text = document.createElement('span');
    text.textContent = labelText;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onToggle(input.checked));
    label.append(text, input);
    return { label, input };
}

function makeLabHexRow(
    labelText: string,
    onCommit: (hex: string) => void,
    onRandom: () => void,
    getCurrent: () => string,
) {
    const row = document.createElement('div');
    row.className = 'lab-hex-row';
    const lbl = document.createElement('span');
    lbl.className = 'lab-hex-label';
    lbl.textContent = labelText;
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 4;
    input.className = 'lab-hex-input';
    input.placeholder = 'HEX';
    input.value = getCurrent();

    const commit = () => {
        const normalized = normalizeHex(input.value);
        if (!normalized) {
            input.value = getCurrent();
            return;
        }
        input.value = normalized;
        if (normalized !== getCurrent()) {
            onCommit(normalized);
        }
    };
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            input.blur();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            input.value = getCurrent();
            input.blur();
        }
    });
    input.addEventListener('blur', commit);
    input.addEventListener('input', () => {
        const normalized = normalizeHex(input.value);
        if (normalized && normalized !== getCurrent()) {
            onCommit(normalized);
        }
    });

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lab-chip-btn';
    btn.textContent = '随机';
    btn.addEventListener('click', () => {
        btn.blur();
        onRandom();
    });
    row.append(lbl, input, btn);
    return { row, input };
}

/**
 * Interactive parameter showcase panel for Maze Lab mode (no progression, no win/lose).
 */
export class MazeLabPanel {
    private readonly root: HTMLDivElement;
    private readonly config: MazeLabConfig;
    private readonly callbacks: MazeLabPanelCallbacks;
    private readonly presetButtons = new Map<LabPresetId, HTMLButtonElement>();
    private readonly sizeButtons = new Map<9 | 13 | 19, HTMLButtonElement>();
    private readonly sliderInputs = new Map<SliderSpec['key'], HTMLInputElement>();
    private readonly sliderReadouts = new Map<SliderSpec['key'], HTMLSpanElement>();
    private readonly capsCheckbox: HTMLInputElement;
    private readonly orbitCheckbox: HTMLInputElement;
    private readonly descEl: HTMLParagraphElement;
    private readonly layoutHexInput: HTMLInputElement;
    private readonly styleHexInput: HTMLInputElement;
    private currentLayoutHex = '0000';
    private currentStyleHex = '0000';

    constructor(initial: MazeLabConfig, callbacks: MazeLabPanelCallbacks) {
        this.config = { ...initial };
        this.callbacks = callbacks;

        this.root = document.createElement('div');
        this.root.id = 'maze-lab-panel';

        const header = document.createElement('div');
        header.className = 'lab-header';
        header.innerHTML = `
            <div class="lab-badge">LAB · 参数展示</div>
            <h2 class="lab-title">迷宫实验室</h2>
            <p class="lab-subtitle">无闯关压力 · 拖拽画面自由环绕，滚轮缩放</p>
        `;

        const presetSection = document.createElement('div');
        presetSection.className = 'lab-section';
        const presetLabel = document.createElement('div');
        presetLabel.className = 'lab-section-title';
        presetLabel.textContent = '另类迷宫预设';
        const presetGrid = document.createElement('div');
        presetGrid.className = 'lab-preset-grid';
        for (const preset of LAB_PRESETS) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'lab-preset-btn';
            btn.textContent = preset.label;
            btn.title = preset.desc;
            btn.addEventListener('click', () => {
                btn.blur();
                const prevBraid = this.config.braidRatio;
                Object.assign(this.config, preset.config, { presetId: preset.id });
                this.syncUI();
                this.callbacks.onChange({ ...this.config }, prevBraid !== this.config.braidRatio);
            });
            this.presetButtons.set(preset.id, btn);
            presetGrid.appendChild(btn);
        }
        const descEl = document.createElement('p');
        descEl.className = 'lab-preset-desc';
        this.descEl = descEl;
        presetSection.append(presetLabel, presetGrid, descEl);

        const sizeSection = document.createElement('div');
        sizeSection.className = 'lab-section';
        const sizeRow = document.createElement('div');
        sizeRow.className = 'lab-inline-row';
        const sizeTitle = document.createElement('span');
        sizeTitle.className = 'lab-section-title';
        sizeTitle.textContent = '展示尺寸';
        const sizeGroup = document.createElement('div');
        sizeGroup.className = 'lab-size-group';
        for (const s of [9, 13, 19] as const) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'lab-chip-btn';
            btn.textContent = `${s}×${s}`;
            btn.addEventListener('click', () => {
                btn.blur();
                if (this.config.size === s) return;
                this.config.size = s;
                this.syncUI();
                this.callbacks.onChange({ ...this.config }, true);
            });
            this.sizeButtons.set(s, btn);
            sizeGroup.appendChild(btn);
        }
        sizeRow.append(sizeTitle, sizeGroup);
        sizeSection.appendChild(sizeRow);

        const sliderSection = document.createElement('div');
        sliderSection.className = 'lab-section lab-sliders';
        for (const spec of SLIDERS) {
            const row = document.createElement('label');
            row.className = 'lab-slider-row';
            const top = document.createElement('div');
            top.className = 'lab-slider-top';
            const name = document.createElement('span');
            name.textContent = spec.label;
            const readout = document.createElement('span');
            readout.className = 'lab-slider-val';
            const displayVal = spec.invertValue ? 1 - this.config[spec.key] : this.config[spec.key];
            readout.textContent = spec.format(displayVal);
            top.append(name, readout);

            const input = document.createElement('input');
            input.type = 'range';
            input.className = 'lab-range';
            input.min = String(spec.min);
            input.max = String(spec.max);
            input.step = String(spec.step);
            input.value = String(displayVal);
            input.addEventListener('input', () => {
                const raw = Number(input.value);
                this.config[spec.key] = spec.invertValue ? 1 - raw : raw;
                readout.textContent = spec.format(raw);
                this.callbacks.onChange({ ...this.config }, Boolean(spec.regenerate));
            });

            this.sliderInputs.set(spec.key, input);
            this.sliderReadouts.set(spec.key, readout);
            row.append(top, input);
            sliderSection.appendChild(row);
        }

        const toggleSection = document.createElement('div');
        toggleSection.className = 'lab-section lab-toggles';

        const caps = makeLabToggle('顶部圆润收边', this.config.showCaps, (val) => {
            this.config.showCaps = val;
            this.callbacks.onChange({ ...this.config }, false);
        });
        this.capsCheckbox = caps.input;

        const orbit = makeLabToggle('自动环绕视角', this.config.autoOrbit, (val) => {
            this.config.autoOrbit = val;
            this.callbacks.onChange({ ...this.config }, false);
        });
        this.orbitCheckbox = orbit.input;

        toggleSection.append(caps.label, orbit.label);

        const viewSection = document.createElement('div');
        viewSection.className = 'lab-section';
        const viewTitle = document.createElement('div');
        viewTitle.className = 'lab-section-title';
        viewTitle.textContent = '快捷视角';
        const viewRow = document.createElement('div');
        viewRow.className = 'lab-btn-row';
        for (const [angle, text] of [
            ['overview', '正俯瞰'],
            ['isometric', '斜透视'],
            ['low', '贴墙低角'],
        ] as const) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'lab-chip-btn';
            btn.textContent = text;
            btn.addEventListener('click', () => {
                btn.blur();
                this.callbacks.onViewAngle(angle);
            });
            viewRow.appendChild(btn);
        }
        viewSection.append(viewTitle, viewRow);

        const seedSection = document.createElement('div');
        seedSection.className = 'lab-section';
        const seedTitle = document.createElement('div');
        seedTitle.className = 'lab-section-title';
        seedTitle.textContent = '4 位 HEX 种子';

        const layoutRow = makeLabHexRow(
            '布局',
            (hex) => this.callbacks.onLayoutHexChange(hex),
            () => this.callbacks.onRandomLayout(),
            () => this.currentLayoutHex,
        );
        this.layoutHexInput = layoutRow.input;

        const styleRow = makeLabHexRow(
            '样式',
            (hex) => this.callbacks.onStyleHexChange(hex),
            () => this.callbacks.onRandomStyle(),
            () => this.currentStyleHex,
        );
        this.styleHexInput = styleRow.input;
        seedSection.append(seedTitle, layoutRow.row, styleRow.row);

        const actionSection = document.createElement('div');
        actionSection.className = 'lab-section lab-actions';
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'lab-back-btn';
        backBtn.textContent = '← 返回开始大门';
        backBtn.addEventListener('click', () => {
            backBtn.blur();
            this.callbacks.onBackToMenu();
        });
        actionSection.append(backBtn);

        this.root.append(
            header,
            presetSection,
            sizeSection,
            seedSection,
            sliderSection,
            toggleSection,
            viewSection,
            actionSection,
        );
        document.body.appendChild(this.root);
        this.syncUI();
    }

    private syncUI() {
        for (const [id, btn] of this.presetButtons) {
            btn.classList.toggle('is-active', id === this.config.presetId);
        }
        const activePreset = LAB_PRESETS.find((p) => p.id === this.config.presetId);
        this.descEl.textContent = activePreset ? activePreset.desc : '';

        for (const [s, btn] of this.sizeButtons) {
            btn.classList.toggle('is-active', s === this.config.size);
        }
        for (const spec of SLIDERS) {
            const input = this.sliderInputs.get(spec.key);
            const readout = this.sliderReadouts.get(spec.key);
            const displayVal = spec.invertValue ? 1 - this.config[spec.key] : this.config[spec.key];
            if (input) input.value = String(displayVal);
            if (readout) readout.textContent = spec.format(displayVal);
        }
        this.capsCheckbox.checked = this.config.showCaps;
        this.orbitCheckbox.checked = this.config.autoOrbit;
    }

    setSeeds(layoutHex: string, styleHex: string) {
        this.currentLayoutHex = layoutHex;
        this.currentStyleHex = styleHex;
        if (document.activeElement !== this.layoutHexInput) {
            this.layoutHexInput.value = layoutHex;
        }
        if (document.activeElement !== this.styleHexInput) {
            this.styleHexInput.value = styleHex;
        }
    }

    setVisible(visible: boolean) {
        this.root.classList.toggle('is-visible', visible);
    }

    getConfig(): MazeLabConfig {
        return { ...this.config };
    }
}
