import { BooleanInput, Button, Label, Panel, TextInput } from '@playcanvas/pcui';
import '@playcanvas/pcui/styles';

import type { BodyTypeSetting } from './character';
import { normalizeHex } from './hex';
import type { Direction } from './maze';

export interface HudCallbacks {
    onBackToMenu: () => void;
    onOpenBenchmark: () => void;
    onNewMaze: () => void;
    onSizeChange: (cells: number) => void;
    onFollowChange: (follow: boolean) => void;
    onFirstPersonChange: (firstPerson: boolean) => void;
    onDirectionChange: (dir: Direction, pressed: boolean) => void;
    onJump: () => void;
    onRandomLayout: () => void;
    onLayoutHexChange: (hex: string) => void;
    onRandomStyle: () => void;
    onStyleHexChange: (hex: string) => void;
    onRandomCharacter: () => void;
    onCharacterHexChange: (hex: string) => void;
    onBodyTypeChange: (bodyType: BodyTypeSetting) => void;
    onSpectateSpeedChange?: (speed: number) => void;
    onSpectateAutoStyleChange?: (enabled: boolean) => void;
    onSpectatePauseChange?: (paused: boolean) => void;
}

export interface HudStats {
    timeSeconds: number;
    steps: number;
    solutionSteps: number;
}

interface HexFieldController {
    setValue: (hex: string) => void;
}

export const formatTime = (seconds: number) => {
    if (seconds < 60) return `${seconds.toFixed(1)}s`;
    const minutes = Math.floor(seconds / 60);
    const rest = Math.floor(seconds % 60);
    return `${minutes}:${rest.toString().padStart(2, '0')}`;
};

function blurToGame(input: HTMLInputElement) {
    input.blur();
    const canvas = document.querySelector('canvas');
    if (canvas instanceof HTMLElement) {
        if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = -1;
        canvas.focus({ preventScroll: true });
    }
}

function createStatCell(title: string, initialValue: string): { dom: HTMLDivElement; label: Label; value: Label } {
    const cell = document.createElement('div');
    cell.className = 'stat-cell';
    const label = new Label({ text: title, class: 'stat-label' });
    const value = new Label({ text: initialValue, class: 'stat-value' });
    cell.append(label.dom, value.dom);
    return { dom: cell, label, value };
}

function createToggleCell(title: string, toggle: BooleanInput): HTMLDivElement {
    const cell = document.createElement('div');
    cell.className = 'toggle-cell';
    const label = new Label({ text: title, class: 'toggle-label' });
    cell.append(label.dom, toggle.dom);
    return cell;
}

interface DifficultyOption {
    label: string;
    size: number;
    hint: string;
}

const DIFFICULTY_OPTIONS: readonly DifficultyOption[] = [
    { label: '简单', size: 13, hint: '轻量热身' },
    { label: '中等', size: 19, hint: '标准挑战' },
    { label: '较大', size: 32, hint: '纵深探索' },
    { label: '复杂', size: 64, hint: '巨型迷宫' },
];

interface DifficultyPickerController {
    dom: HTMLDivElement;
    setValue: (cells: number) => void;
    getValue: () => number;
}

function createDifficultyPicker(initialSize: number, onChange: (cells: number) => void): DifficultyPickerController {
    let currentSize = initialSize;
    let isOpen = false;

    const root = document.createElement('div');
    root.className = 'difficulty-picker';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'difficulty-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');

    const triggerText = document.createElement('span');
    triggerText.className = 'difficulty-trigger-text';

    const triggerBadge = document.createElement('span');
    triggerBadge.className = 'difficulty-trigger-badge';

    const chevron = document.createElement('span');
    chevron.className = 'difficulty-chevron';
    chevron.innerHTML =
        '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    trigger.append(triggerText, triggerBadge, chevron);

    const popover = document.createElement('div');
    popover.className = 'difficulty-popover';
    popover.setAttribute('role', 'listbox');
    popover.setAttribute('aria-label', '迷宫难度');

    const optionButtons = new Map<number, HTMLButtonElement>();

    const setOpen = (open: boolean) => {
        if (isOpen === open) return;
        isOpen = open;
        root.classList.toggle('is-open', open);
        trigger.setAttribute('aria-expanded', String(open));
    };

    const renderSelection = (cells: number) => {
        currentSize = cells;
        const matched = DIFFICULTY_OPTIONS.find((opt) => opt.size === cells);
        triggerText.textContent = matched ? matched.label : '自定义';
        triggerBadge.textContent = `${cells}×${cells}`;
        for (const [size, btn] of optionButtons) {
            const active = size === cells;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', String(active));
        }
    };

    for (const opt of DIFFICULTY_OPTIONS) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'difficulty-option';
        item.setAttribute('role', 'option');
        item.innerHTML = `
            <span class="difficulty-option-main">
                <span class="difficulty-option-dot"></span>
                <span class="difficulty-option-label">${opt.label}</span>
                <span class="difficulty-option-hint">${opt.hint}</span>
            </span>
            <span class="difficulty-option-meta">
                <span class="difficulty-option-size">${opt.size}×${opt.size}</span>
                <span class="difficulty-option-check" aria-hidden="true">✓</span>
            </span>
        `;
        item.addEventListener('click', () => {
            const changed = opt.size !== currentSize;
            renderSelection(opt.size);
            setOpen(false);
            trigger.blur();
            const canvas = document.querySelector('canvas');
            if (canvas instanceof HTMLElement) {
                if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = -1;
                canvas.focus({ preventScroll: true });
            }
            if (changed) onChange(opt.size);
        });
        optionButtons.set(opt.size, item);
        popover.append(item);
    }

    trigger.addEventListener('click', (event) => {
        event.stopPropagation();
        setOpen(!isOpen);
    });

    document.addEventListener('pointerdown', (event) => {
        if (isOpen && !root.contains(event.target as Node)) {
            setOpen(false);
        }
    });

    document.addEventListener('keydown', (event) => {
        if (isOpen && event.key === 'Escape') {
            setOpen(false);
            trigger.blur();
        }
    });

    root.append(trigger, popover);
    renderSelection(initialSize);

    return {
        dom: root,
        setValue: renderSelection,
        getValue: () => currentSize,
    };
}

/** The PCUI overlay panel: status, stats, maze/character controls and an on-screen arrow pad. */
export class Hud {
    private readonly statusLabel = new Label({ text: '加载中…', class: 'status-banner' });
    private readonly timeValue: Label;
    private readonly stepsLabel: Label;
    private readonly stepsValue: Label;
    private readonly shortestValue: Label;
    private readonly styleInfoLabel = new Label({ text: '', class: 'seed-summary' });
    private readonly charInfoLabel = new Label({ text: '', class: 'seed-summary' });
    private readonly followToggle = new BooleanInput({ value: false, type: 'toggle' });
    private readonly firstPersonToggle = new BooleanInput({ value: false, type: 'toggle' });
    private readonly autoStyleToggle = new BooleanInput({ value: true, type: 'toggle' });
    private readonly sizePicker: DifficultyPickerController;

    private readonly layoutHexField: HexFieldController;
    private readonly styleHexField: HexFieldController;
    private readonly charHexField: HexFieldController;
    private readonly charRowEl: HTMLDivElement;
    private readonly bodyTypeRowEl: HTMLDivElement;
    private readonly bodyTypeButtons = new Map<BodyTypeSetting, HTMLButtonElement>();
    private readonly hostElement: HTMLElement;
    private readonly panel: Panel;
    private readonly padSection: HTMLDivElement;
    private readonly spectateToolsSection: HTMLDivElement;
    private readonly speedValueEl: HTMLSpanElement;
    private readonly speedSliderEl: HTMLInputElement;
    private readonly speedPresetButtons = new Map<number, HTMLButtonElement>();
    private readonly pauseBtn: HTMLButtonElement;
    private readonly backMenuBtn: HTMLButtonElement;

    private suppressFirstPersonChange = false;
    private suppressFollowChange = false;
    private suppressAutoStyleChange = false;
    private spectatePaused = false;
    private spectateMode = false;

    constructor(callbacks: HudCallbacks) {
        this.sizePicker = createDifficultyPicker(13, (cells) => callbacks.onSizeChange(cells));
        const panel = new Panel({
            headerText: 'Maze Fortress · 3D 迷宫',
            collapsible: true,
            class: 'hud-root',
        });
        this.panel = panel;

        const statsGrid = document.createElement('div');
        statsGrid.className = 'stats-grid';
        const timeStat = createStatCell('时间', '0.0s');
        const stepsStat = createStatCell('步数', '0');
        const shortestStat = createStatCell('最短', '—');
        this.timeValue = timeStat.value;
        this.stepsLabel = stepsStat.dom.querySelector('.stat-label')
            ? stepsStat.label
            : new Label({ text: '步数', class: 'stat-label' });
        this.stepsValue = stepsStat.value;
        this.shortestValue = shortestStat.value;
        statsGrid.append(timeStat.dom, stepsStat.dom, shortestStat.dom);

        const controlsSection = document.createElement('div');
        controlsSection.className = 'hud-section';

        const mazeRow = document.createElement('div');
        mazeRow.className = 'hud-row';
        const sizeLabel = new Label({ text: '难度', class: 'row-label' });
        this.sizePicker.dom.style.flex = '1';

        const newMazeButton = new Button({ text: '新迷宫 (R)', class: 'btn-primary' });
        newMazeButton.on('click', () => {
            (newMazeButton.dom as HTMLElement).blur();
            callbacks.onNewMaze();
        });
        mazeRow.append(sizeLabel.dom, this.sizePicker.dom, newMazeButton.dom);

        const toggleGrid = document.createElement('div');
        toggleGrid.className = 'toggle-grid';
        this.followToggle.on('change', (value: boolean) => {
            if (this.suppressFollowChange) return;
            callbacks.onFollowChange(value);
        });
        this.firstPersonToggle.on('change', (value: boolean) => {
            if (this.suppressFirstPersonChange) return;
            callbacks.onFirstPersonChange(value);
        });
        toggleGrid.append(
            createToggleCell('跟随视角', this.followToggle),
            createToggleCell('第一人称 (E)', this.firstPersonToggle),
        );
        controlsSection.append(mazeRow, toggleGrid);

        const seedPanel = new Panel({
            headerText: '种子与外观',
            collapsible: true,
            class: 'hud-subpanel',
        });

        const layoutRow = this.createHexRow('布局', callbacks.onLayoutHexChange, callbacks.onRandomLayout);
        this.layoutHexField = layoutRow.field;

        const styleRow = this.createHexRow('样式', callbacks.onStyleHexChange, callbacks.onRandomStyle);
        this.styleHexField = styleRow.field;

        const charRow = this.createHexRow('小人', callbacks.onCharacterHexChange, callbacks.onRandomCharacter);
        this.charHexField = charRow.field;
        this.charRowEl = charRow.dom;

        const bodyTypeRow = document.createElement('div');
        bodyTypeRow.className = 'hud-row body-type-row';
        this.bodyTypeRowEl = bodyTypeRow;
        const bodyTypeLabel = new Label({ text: '体态', class: 'row-label' });
        const bodyTypeGroup = document.createElement('div');
        bodyTypeGroup.className = 'body-type-group';
        const bodyOptions: Array<{ value: BodyTypeSetting; label: string }> = [
            { value: 'auto', label: '随机' },
            { value: 'normal', label: '普通' },
            { value: 'tall', label: '高个' },
            { value: 'scientist', label: '科学家' },
        ];
        for (const opt of bodyOptions) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'body-type-btn';
            btn.textContent = opt.label;
            btn.classList.toggle('is-active', opt.value === 'auto');
            btn.addEventListener('click', () => {
                this.setBodyType(opt.value);
                btn.blur();
                const canvas = document.querySelector('canvas');
                if (canvas instanceof HTMLElement) {
                    if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = -1;
                    canvas.focus({ preventScroll: true });
                }
                callbacks.onBodyTypeChange(opt.value);
            });
            this.bodyTypeButtons.set(opt.value, btn);
            bodyTypeGroup.append(btn);
        }
        bodyTypeRow.append(bodyTypeLabel.dom, bodyTypeGroup);

        seedPanel.append(layoutRow.dom);
        seedPanel.append(styleRow.dom);
        seedPanel.append(this.styleInfoLabel);
        seedPanel.append(charRow.dom);
        seedPanel.append(this.charInfoLabel);
        seedPanel.append(bodyTypeRow);

        const padSection = document.createElement('div');
        padSection.className = 'hud-section';
        padSection.append(this.createArrowPad(callbacks.onDirectionChange, callbacks.onJump));
        this.padSection = padSection;

        const spectateToolsSection = document.createElement('div');
        spectateToolsSection.className = 'hud-section spectate-tools-section';
        spectateToolsSection.style.display = 'none';

        const speedHeader = document.createElement('div');
        speedHeader.className = 'spectate-speed-header';
        const speedTitle = document.createElement('span');
        speedTitle.className = 'row-label';
        speedTitle.textContent = '观战速度';
        const speedValue = document.createElement('span');
        speedValue.className = 'spectate-speed-value';
        speedValue.textContent = '1.5×';
        this.speedValueEl = speedValue;
        speedHeader.append(speedTitle, speedValue);

        const speedSlider = document.createElement('input');
        speedSlider.type = 'range';
        speedSlider.className = 'spectate-speed-slider';
        speedSlider.min = '0.5';
        speedSlider.max = '4';
        speedSlider.step = '0.1';
        speedSlider.value = '1.5';
        this.speedSliderEl = speedSlider;
        speedSlider.addEventListener('input', () => {
            const speed = Number(speedSlider.value);
            this.syncSpeedUI(speed);
            callbacks.onSpectateSpeedChange?.(speed);
        });

        const presetRow = document.createElement('div');
        presetRow.className = 'spectate-speed-presets';
        for (const preset of [0.5, 1, 1.5, 2, 3]) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'spectate-preset-btn';
            btn.textContent = `${preset}×`;
            btn.classList.toggle('is-active', preset === 1.5);
            btn.addEventListener('click', () => {
                btn.blur();
                this.syncSpeedUI(preset);
                callbacks.onSpectateSpeedChange?.(preset);
            });
            this.speedPresetButtons.set(preset, btn);
            presetRow.append(btn);
        }

        const spectateActionRow = document.createElement('div');
        spectateActionRow.className = 'spectate-action-row';
        const pauseBtn = document.createElement('button');
        pauseBtn.type = 'button';
        pauseBtn.className = 'spectate-pause-btn';
        pauseBtn.textContent = '⏸ 暂停观战';
        pauseBtn.addEventListener('click', () => {
            pauseBtn.blur();
            this.setSpectatePaused(!this.spectatePaused);
            callbacks.onSpectatePauseChange?.(this.spectatePaused);
        });
        this.pauseBtn = pauseBtn;

        this.autoStyleToggle.on('change', (value: boolean) => {
            if (this.suppressAutoStyleChange) return;
            callbacks.onSpectateAutoStyleChange?.(value);
        });
        const autoStyleCell = createToggleCell('换关换装', this.autoStyleToggle);
        autoStyleCell.classList.add('spectate-autostyle-cell');
        spectateActionRow.append(pauseBtn, autoStyleCell);

        const benchBtn = new Button({ text: '🤖 AI 切换与评测榜', class: 'btn-primary' });
        benchBtn.dom.style.width = '100%';
        benchBtn.on('click', () => {
            (benchBtn.dom as HTMLElement).blur();
            callbacks.onOpenBenchmark();
        });

        spectateToolsSection.append(speedHeader, speedSlider, presetRow, spectateActionRow, benchBtn.dom);
        this.spectateToolsSection = spectateToolsSection;

        panel.append(this.statusLabel);
        panel.append(statsGrid);
        panel.append(controlsSection);
        panel.append(seedPanel);
        panel.append(padSection);
        panel.append(spectateToolsSection);

        const host = document.getElementById('hud');
        if (!host) throw new Error('#hud element missing');
        this.hostElement = host;
        host.appendChild(panel.dom);

        // Standalone bottom-left Back button (large in overview/follow, compact in first-person)
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'back-menu-btn';
        backBtn.textContent = '← 返回开始大门';
        backBtn.addEventListener('click', () => {
            backBtn.blur();
            callbacks.onBackToMenu();
        });
        document.body.appendChild(backBtn);
        this.backMenuBtn = backBtn;
    }

    private createHexRow(
        labelText: string,
        onHexChange: (hex: string) => void,
        onRandom: () => void,
    ): { dom: HTMLDivElement; field: HexFieldController } {
        const row = document.createElement('div');
        row.className = 'hud-row';
        const label = new Label({ text: labelText, class: 'row-label' });
        const hexInput = new TextInput({
            value: '0000',
            keyChange: true,
            class: 'hex-input',
        });

        let currentHex = '0000';
        let suppressChange = false;

        const setValue = (hex: string) => {
            currentHex = hex;
            if (hexInput.value !== hex) {
                suppressChange = true;
                hexInput.value = hex;
                suppressChange = false;
            }
        };

        const nativeInput = hexInput.input;
        nativeInput.maxLength = 4;
        nativeInput.placeholder = 'HEX';

        const commitInput = () => {
            const normalized = normalizeHex(nativeInput.value);
            if (!normalized) {
                setValue(currentHex);
                return;
            }
            if (normalized !== currentHex) {
                onHexChange(normalized);
            }
            setValue(normalized);
        };

        nativeInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                commitInput();
                blurToGame(nativeInput);
            } else if (event.key === 'Escape') {
                event.preventDefault();
                setValue(currentHex);
                blurToGame(nativeInput);
            }
        });
        nativeInput.addEventListener('blur', commitInput);

        hexInput.on('change', (value: string) => {
            if (suppressChange) return;
            const normalized = normalizeHex(value);
            if (normalized && normalized !== currentHex) {
                onHexChange(normalized);
            }
        });

        const randomButton = new Button({ text: '随机', class: 'btn-random' });
        randomButton.on('click', () => {
            (randomButton.dom as HTMLElement).blur();
            onRandom();
        });

        row.append(label.dom, hexInput.dom, randomButton.dom);
        return { dom: row, field: { setValue } };
    }

    setVisible(visible: boolean) {
        this.hostElement.style.display = visible ? '' : 'none';
        this.backMenuBtn.style.display = visible ? '' : 'none';
        const hint = document.querySelector('.hint');
        if (hint instanceof HTMLElement) {
            hint.style.display = visible ? '' : 'none';
        }
    }

    setSpectateMode(spectate: boolean) {
        this.spectateMode = spectate;
        this.panel.headerText = spectate ? 'Maze Fortress · AI 观战' : 'Maze Fortress · 3D 迷宫';
        this.stepsLabel.text = spectate ? '已通关' : '步数';
        this.padSection.style.display = spectate ? 'none' : '';
        this.spectateToolsSection.style.display = spectate ? '' : 'none';
        this.charRowEl.style.display = spectate ? 'none' : '';
        this.charInfoLabel.dom.style.display = spectate ? 'none' : '';
        this.bodyTypeRowEl.style.display = spectate ? 'none' : '';
        if (!spectate) {
            this.setSpectatePaused(false);
        }
    }

    setSpectateSpeed(speed: number) {
        this.syncSpeedUI(speed);
    }

    setSpectateAutoStyle(enabled: boolean) {
        if (Boolean(this.autoStyleToggle.value) === enabled) return;
        this.suppressAutoStyleChange = true;
        this.autoStyleToggle.value = enabled;
        this.suppressAutoStyleChange = false;
    }

    setSpectatePaused(paused: boolean) {
        this.spectatePaused = paused;
        this.pauseBtn.textContent = paused ? '▶ 继续观战' : '⏸ 暂停观战';
        this.pauseBtn.classList.toggle('is-paused', paused);
    }

    private syncSpeedUI(speed: number) {
        const clamped = Math.max(0.5, Math.min(4, Number(speed.toFixed(1))));
        this.speedSliderEl.value = String(clamped);
        this.speedValueEl.textContent = `${clamped.toFixed(1)}×`;
        for (const [preset, btn] of this.speedPresetButtons) {
            btn.classList.toggle('is-active', Math.abs(preset - clamped) < 0.05);
        }
    }

    setStatus(text: string) {
        this.statusLabel.text = text;
        const won = text.includes('通关') || text.includes('到达终点') || text.includes('恭喜');
        this.statusLabel.dom.classList.toggle('is-won', won);
    }

    setStats(stats: HudStats & { cleared?: number }) {
        this.timeValue.text = formatTime(stats.timeSeconds);
        this.stepsValue.text = this.spectateMode ? `${stats.cleared ?? 0} 关` : String(stats.steps);
        this.shortestValue.text = `${stats.solutionSteps} 步`;
    }

    setSize(cells: number) {
        if (this.sizePicker.getValue() === cells) return;
        this.sizePicker.setValue(cells);
    }

    setFollow(enabled: boolean) {
        if (Boolean(this.followToggle.value) === enabled) return;
        this.suppressFollowChange = true;
        this.followToggle.value = enabled;
        this.suppressFollowChange = false;
    }

    setFirstPerson(enabled: boolean) {
        this.backMenuBtn.classList.toggle('is-compact', enabled);
        if (Boolean(this.firstPersonToggle.value) === enabled) return;
        this.suppressFirstPersonChange = true;
        this.firstPersonToggle.value = enabled;
        this.suppressFirstPersonChange = false;
    }

    setLayoutHex(hex: string) {
        this.layoutHexField.setValue(hex);
    }

    setMazeStyle(hex: string, summary: string) {
        this.styleHexField.setValue(hex);
        this.styleInfoLabel.text = summary;
    }

    setCharacter(hex: string, summary: string) {
        this.charHexField.setValue(hex);
        this.charInfoLabel.text = summary;
    }

    setBodyType(bodyType: BodyTypeSetting) {
        for (const [val, btn] of this.bodyTypeButtons) {
            btn.classList.toggle('is-active', val === bodyType);
        }
    }

    private createArrowPad(onDirectionChange: (dir: Direction, pressed: boolean) => void, onJump: () => void) {
        const pad = document.createElement('div');
        pad.className = 'pad';

        const placements: Array<{ dir: Direction; text: string; column: number; row: number }> = [
            { dir: 'north', text: '↑', column: 2, row: 1 },
            { dir: 'west', text: '←', column: 1, row: 2 },
            { dir: 'south', text: '↓', column: 2, row: 2 },
            { dir: 'east', text: '→', column: 3, row: 2 },
        ];

        for (const { dir, text, column, row } of placements) {
            const button = new Button({ text });
            button.dom.style.gridColumnStart = String(column);
            button.dom.style.gridRowStart = String(row);
            let active = false;
            const release = () => {
                if (!active) return;
                active = false;
                button.dom.classList.remove('is-pressed');
                onDirectionChange(dir, false);
            };
            button.dom.addEventListener('pointerdown', (event) => {
                event.preventDefault();
                active = true;
                button.dom.classList.add('is-pressed');
                onDirectionChange(dir, true);
            });
            button.dom.addEventListener('pointerup', release);
            button.dom.addEventListener('pointercancel', release);
            button.dom.addEventListener('pointerleave', release);
            pad.appendChild(button.dom);
        }

        const jumpButton = new Button({ text: '跳', class: 'pad-jump' });
        jumpButton.dom.style.gridColumnStart = '3';
        jumpButton.dom.style.gridRowStart = '1';
        jumpButton.dom.addEventListener('pointerdown', (event) => {
            event.preventDefault();
            jumpButton.dom.classList.add('is-pressed');
            onJump();
        });
        const releaseJump = () => jumpButton.dom.classList.remove('is-pressed');
        jumpButton.dom.addEventListener('pointerup', releaseJump);
        jumpButton.dom.addEventListener('pointercancel', releaseJump);
        jumpButton.dom.addEventListener('pointerleave', releaseJump);
        pad.appendChild(jumpButton.dom);

        return pad;
    }
}
