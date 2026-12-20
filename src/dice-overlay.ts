import type { CardinalDirection, DiceResult, MazeAIController } from './ai/ai-api';
import { BASE_DICE_LUCK, MAX_DICE_LUCK } from './ai/dice';
import { ExplorerAI, type ExplorerPersonalityId } from './ai/explorer-ai';
import {
    characterParamsFromHex,
    generateRacerName,
    randomCharacterHex,
    type BodyType,
    type CharacterParams,
} from './character';
import { normalizeHex } from './hex';

const DIR_LABEL: Record<CardinalDirection, string> = {
    north: '↑ 北',
    east: '→ 东',
    south: '↓ 南',
    west: '← 西',
};

const PERSONALITY_IDS: readonly ExplorerPersonalityId[] = ['compass', 'gambler', 'sprinter'];

export interface RacerPanelMeta {
    name: string;
    personality: string;
    hex?: string;
    bodyType?: BodyType;
    shirtColor?: string;
}

export interface RacerSwapSelection {
    bot: MazeAIController;
    params?: CharacterParams;
    customName?: string;
}

const BODY_TYPE_OPTIONS: ReadonlyArray<{ value: BodyType; label: string }> = [
    { value: 'normal', label: '普通' },
    { value: 'tall', label: '高个' },
    { value: 'scientist', label: '科学家' },
];

interface RacerSlotDom {
    card: HTMLDivElement;
    headWindow: HTMLDivElement;
    title: HTMLSpanElement;
    leadBadge: HTMLSpanElement;
    personality: HTMLDivElement;
    swapBtn: HTMLButtonElement;
    popover: HTMLDivElement;
    action: HTMLDivElement;
    colorSwatch: HTMLSpanElement;
    hexInput: HTMLInputElement;
    currentHex: string;
    currentBodyType: BodyType;
    bodyBtns: Map<BodyType, HTMLButtonElement>;
    luck: HTMLSpanElement;
    luckFill: HTMLDivElement;
    result: HTMLDivElement;
    progressLabel: HTMLSpanElement;
    progressPct: HTMLSpanElement;
    progressFill: HTMLDivElement;
    lastProgressKey: string;
    lastProgressUpdateMs: number;
    cachedHeadRect: DOMRect | null;
    lastActionText: string;
    lastOutcome: 'playing' | 'won' | 'lost' | '';
    lastIsLeading: boolean;
    hideTimer: number | null;
}

/** Right-side spectate panel: live 3D head portraits, names, personalities, AI swap popover, actions & dice. */
export class DiceOverlay {
    private readonly root: HTMLDivElement;
    private readonly slots: RacerSlotDom[] = [];
    private openSlotIndex: number | null = null;
    private selectedIndex: number | null = null;
    private getRegisteredBots: () => MazeAIController[] = () => [];
    private onSelectBot: ((index: number, selection: RacerSwapSelection) => void) | null = null;
    private onSelectFollow: ((index: number | null) => void) | null = null;
    private onRacerStyleChange: ((index: number, hex: string, bodyType: BodyType) => void) | null = null;
    private onHoverRacer: ((index: number | null) => void) | null = null;
    private hoveredIndex: number | null = null;
    private headRectsDirty = true;
    private headRectRefreshUntilMs = 0;
    private cachedOverlayRect: DOMRect | null = null;

    constructor(options?: {
        getRegisteredBots?: () => MazeAIController[];
        onSelectBot?: (index: number, selection: RacerSwapSelection) => void;
    }) {
        if (options?.getRegisteredBots) this.getRegisteredBots = options.getRegisteredBots;
        if (options?.onSelectBot) this.onSelectBot = options.onSelectBot;

        this.root = document.createElement('div');
        this.root.id = 'dice-overlay';
        this.root.setAttribute('aria-live', 'polite');

        for (let i = 0; i < 6; i++) {
            const card = document.createElement('div');
            card.className = 'dice-card';
            card.innerHTML = `
                <div class="dice-card-top">
                    <div class="dice-head-window" aria-hidden="true"></div>
                    <div class="dice-card-info">
                        <div class="dice-card-head">
                            <span class="dice-racer-name-wrap">
                                <span class="dice-racer-name">${i + 1}号小人</span>
                                <span class="dice-lead-badge">领跑</span>
                            </span>
                            <button type="button" class="dice-swap-btn" aria-haspopup="listbox" aria-expanded="false">换一个来</button>
                        </div>
                        <div class="dice-personality-row">
                            <div class="dice-personality">性格：--</div>
                        </div>
                        <div class="dice-action-text">准备出发…</div>
                    </div>
                </div>
                <div class="dice-style-row">
                    <span class="dice-style-label">样式</span>
                    <span class="dice-color-swatch" aria-hidden="true"></span>
                    <input type="text" class="dice-hex-input" maxlength="4" value="0000" aria-label="小人样式种子" spellcheck="false" autocomplete="off" />
                    <button type="button" class="dice-rand-btn">随机</button>
                    <div class="dice-body-group" role="group" aria-label="小人体态">
                        <button type="button" class="dice-body-btn" data-body="normal">普通</button>
                        <button type="button" class="dice-body-btn" data-body="tall">高个</button>
                        <button type="button" class="dice-body-btn" data-body="scientist">科学家</button>
                    </div>
                </div>
                <div class="dice-card-bottom">
                    <div class="dice-luck-row">
                        <span class="dice-luck-badge">🍀 ${BASE_DICE_LUCK.toFixed(1)}%</span>
                        <div class="dice-luck-bar"><div class="dice-luck-fill"></div></div>
                    </div>
                    <div class="dice-stage">
                        <div class="dice-cube" aria-hidden="true">
                            <span class="dice-pip"></span>
                            <span class="dice-pip"></span>
                            <span class="dice-pip"></span>
                            <span class="dice-pip"></span>
                        </div>
                        <div class="dice-result-text">未掷骰</div>
                    </div>
                </div>
                <div class="dice-progress-section">
                    <div class="dice-progress-meta">
                        <span class="dice-progress-label">已走 0 步 · 距终点 -- 步</span>
                        <span class="dice-progress-pct">0%</span>
                    </div>
                    <div class="dice-progress-bar">
                        <div class="dice-progress-fill"></div>
                    </div>
                </div>
                <div class="dice-swap-popover" role="listbox" aria-label="选择更换的 AI"></div>
            `;

            const swapBtn = card.querySelector('.dice-swap-btn') as HTMLButtonElement;
            const popover = card.querySelector('.dice-swap-popover') as HTMLDivElement;
            // Mount popover directly on body so #dice-overlay.is-compact overflow and card transforms never clip it.
            document.body.append(popover);

            swapBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (this.openSlotIndex === i) {
                    this.closePopover();
                } else {
                    this.openPopover(i);
                }
            });

            popover.addEventListener('click', (event) => {
                event.stopPropagation();
            });

            card.addEventListener('click', () => {
                const next = this.selectedIndex === i ? null : i;
                this.setSelectedIndex(next);
                this.onSelectFollow?.(next);
            });

            card.addEventListener('pointerenter', () => {
                if (this.hoveredIndex === i) return;
                this.hoveredIndex = i;
                this.onHoverRacer?.(i);
            });

            card.addEventListener('pointerleave', () => {
                if (this.hoveredIndex === i) {
                    this.hoveredIndex = null;
                    this.onHoverRacer?.(null);
                }
            });

            const styleRow = card.querySelector('.dice-style-row') as HTMLDivElement;
            const colorSwatch = card.querySelector('.dice-color-swatch') as HTMLSpanElement;
            const hexInput = card.querySelector('.dice-hex-input') as HTMLInputElement;
            const randBtn = card.querySelector('.dice-rand-btn') as HTMLButtonElement;
            const bodyBtns = new Map<BodyType, HTMLButtonElement>();

            styleRow.addEventListener('click', (event) => {
                event.stopPropagation();
            });

            const slotObj: RacerSlotDom = {
                card,
                headWindow: card.querySelector('.dice-head-window') as HTMLDivElement,
                title: card.querySelector('.dice-racer-name') as HTMLSpanElement,
                leadBadge: card.querySelector('.dice-lead-badge') as HTMLSpanElement,
                personality: card.querySelector('.dice-personality') as HTMLDivElement,
                swapBtn,
                popover,
                action: card.querySelector('.dice-action-text') as HTMLDivElement,
                colorSwatch,
                hexInput,
                currentHex: '0000',
                currentBodyType: 'normal',
                bodyBtns,
                luck: card.querySelector('.dice-luck-badge') as HTMLSpanElement,
                luckFill: card.querySelector('.dice-luck-fill') as HTMLDivElement,
                result: card.querySelector('.dice-result-text') as HTMLDivElement,
                progressLabel: card.querySelector('.dice-progress-label') as HTMLSpanElement,
                progressPct: card.querySelector('.dice-progress-pct') as HTMLSpanElement,
                progressFill: card.querySelector('.dice-progress-fill') as HTMLDivElement,
                lastProgressKey: '',
                lastProgressUpdateMs: 0,
                cachedHeadRect: null,
                lastActionText: '',
                lastOutcome: '',
                lastIsLeading: false,
                hideTimer: null,
            };

            const commitHex = () => {
                const normalized = normalizeHex(hexInput.value);
                if (!normalized) {
                    hexInput.value = slotObj.currentHex;
                    return;
                }
                hexInput.value = normalized;
                if (normalized !== slotObj.currentHex) {
                    slotObj.currentHex = normalized;
                    this.onRacerStyleChange?.(i, normalized, slotObj.currentBodyType);
                }
            };

            hexInput.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    commitHex();
                    hexInput.blur();
                } else if (event.key === 'Escape') {
                    event.preventDefault();
                    hexInput.value = slotObj.currentHex;
                    hexInput.blur();
                }
            });
            hexInput.addEventListener('blur', commitHex);
            hexInput.addEventListener('input', () => {
                const normalized = normalizeHex(hexInput.value);
                if (normalized && normalized !== slotObj.currentHex) {
                    slotObj.currentHex = normalized;
                    this.onRacerStyleChange?.(i, normalized, slotObj.currentBodyType);
                }
            });

            randBtn.addEventListener('click', () => {
                randBtn.blur();
                const nextHex = randomCharacterHex();
                slotObj.currentHex = nextHex;
                hexInput.value = nextHex;
                this.onRacerStyleChange?.(i, nextHex, slotObj.currentBodyType);
            });

            for (const opt of BODY_TYPE_OPTIONS) {
                const btn = card.querySelector(`.dice-body-btn[data-body="${opt.value}"]`) as HTMLButtonElement;
                btn.addEventListener('click', () => {
                    btn.blur();
                    if (slotObj.currentBodyType === opt.value) return;
                    this.applyBodyTypeActive(slotObj, opt.value);
                    this.onRacerStyleChange?.(i, slotObj.currentHex, opt.value);
                });
                bodyBtns.set(opt.value, btn);
            }

            this.slots.push(slotObj);
            this.root.append(card);
        }

        document.addEventListener('pointerdown', (event) => {
            if (this.openSlotIndex === null) return;
            const slot = this.slots[this.openSlotIndex];
            if (slot && !slot.popover.contains(event.target as Node) && !slot.swapBtn.contains(event.target as Node)) {
                this.closePopover();
            }
        });

        document.addEventListener('keydown', (event) => {
            if (this.openSlotIndex !== null && event.key === 'Escape') {
                this.closePopover();
            }
        });

        this.root.addEventListener('scroll', () => {
            this.markHeadRectsDirty(0);
            if (this.openSlotIndex !== null) {
                this.positionPopover(this.slots[this.openSlotIndex]);
            }
        });

        window.addEventListener('resize', () => {
            this.markHeadRectsDirty(0);
            if (this.openSlotIndex !== null) {
                this.positionPopover(this.slots[this.openSlotIndex]);
            }
        });

        if (typeof ResizeObserver !== 'undefined') {
            const resizeObserver = new ResizeObserver(() => {
                this.markHeadRectsDirty(0);
            });
            resizeObserver.observe(this.root);
        }

        document.body.append(this.root);
        this.setVisible(false);
    }

    private markHeadRectsDirty(transitionMs = 0) {
        this.headRectsDirty = true;
        if (transitionMs > 0) {
            this.headRectRefreshUntilMs = Math.max(this.headRectRefreshUntilMs, performance.now() + transitionMs);
        }
    }

    setHandlers(
        getRegisteredBots: () => MazeAIController[],
        onSelectBot: (index: number, selection: RacerSwapSelection) => void,
        onSelectFollow?: (index: number | null) => void,
        onRacerStyleChange?: (index: number, hex: string, bodyType: BodyType) => void,
        onHoverRacer?: (index: number | null) => void,
    ) {
        this.getRegisteredBots = getRegisteredBots;
        this.onSelectBot = onSelectBot;
        if (onSelectFollow) this.onSelectFollow = onSelectFollow;
        if (onRacerStyleChange) this.onRacerStyleChange = onRacerStyleChange;
        if (onHoverRacer) this.onHoverRacer = onHoverRacer;
    }

    setSelectedIndex(index: number | null) {
        this.selectedIndex = index;
        for (let i = 0; i < this.slots.length; i++) {
            this.slots[i].card.classList.toggle('is-selected', index === i);
        }
        this.markHeadRectsDirty(260);
    }

    setVisible(visible: boolean) {
        if (!visible) {
            this.closePopover();
            if (this.hoveredIndex !== null) {
                this.hoveredIndex = null;
                this.onHoverRacer?.(null);
            }
        } else {
            this.markHeadRectsDirty(320);
        }
        this.root.classList.toggle('is-visible', visible);
    }

    refreshHeadRectsIfNeeded(nowMs = performance.now()): void {
        if (!this.headRectsDirty && nowMs >= this.headRectRefreshUntilMs) return;
        this.cachedOverlayRect = this.root.getBoundingClientRect();
        for (const slot of this.slots) {
            if (slot.card.style.display === 'none') {
                slot.cachedHeadRect = null;
                continue;
            }
            slot.cachedHeadRect = slot.headWindow.getBoundingClientRect();
        }
        this.headRectsDirty = false;
    }

    getHeadRect(index: number): DOMRect | null {
        const slot = this.slots[index];
        if (!slot || slot.card.style.display === 'none' || !slot.cachedHeadRect) return null;
        const rect = slot.cachedHeadRect;
        const overlayRect = this.cachedOverlayRect;
        if (overlayRect && (rect.bottom <= overlayRect.top + 4 || rect.top >= overlayRect.bottom - 4)) {
            return null;
        }
        return rect;
    }

    updateRacerMeta(index: number, meta: { name: string; personality: string }) {
        const slot = this.slots[index];
        if (!slot) return;
        slot.title.textContent = meta.name;
        slot.personality.textContent = `性格：${meta.personality || '标准探索'}`;
        this.markHeadRectsDirty(120);
    }

    resetAll(metas: readonly RacerPanelMeta[]) {
        this.closePopover();
        this.root.classList.toggle('is-compact', metas.length >= 4);
        if (this.selectedIndex !== null && this.selectedIndex >= metas.length) {
            this.setSelectedIndex(null);
        }
        for (let i = 0; i < this.slots.length; i++) {
            const slot = this.slots[i];
            const meta = metas[i];
            if (slot.hideTimer !== null) {
                window.clearTimeout(slot.hideTimer);
                slot.hideTimer = null;
            }
            if (!meta) {
                slot.card.style.display = 'none';
                continue;
            }
            slot.card.style.display = '';
            slot.title.textContent = meta.name ?? `${i + 1}号小人`;
            slot.personality.textContent = `性格：${meta.personality || '标准探索'}`;
            slot.action.textContent = '准备出发…';
            slot.progressLabel.textContent = '已走 0 步 · 距终点 -- 步';
            slot.progressPct.textContent = '0%';
            slot.progressFill.style.width = '0%';
            slot.lastProgressKey = '';
            slot.lastProgressUpdateMs = 0;
            slot.lastActionText = '准备出发…';
            slot.lastOutcome = 'playing';
            slot.lastIsLeading = false;
            if (meta.hex) {
                slot.currentHex = meta.hex;
                slot.hexInput.value = meta.hex;
            }
            if (meta.bodyType) {
                this.applyBodyTypeActive(slot, meta.bodyType);
            }
            if (meta.shirtColor) {
                slot.colorSwatch.style.background = meta.shirtColor;
                slot.progressFill.style.background = `linear-gradient(90deg, ${meta.shirtColor}, #2ee6a8)`;
            }
            this.updateLuck(slot, BASE_DICE_LUCK);
            slot.card.classList.remove('is-rolling', 'is-landed', 'is-winner', 'is-loser', 'is-leading');
            slot.result.textContent = '未掷骰';
        }
        this.markHeadRectsDirty(260);
    }

    syncRacerAppearance(index: number, hex: string, bodyType: BodyType, shirtColor: string) {
        const slot = this.slots[index];
        if (!slot) return;
        slot.currentHex = hex;
        if (document.activeElement !== slot.hexInput) {
            slot.hexInput.value = hex;
        }
        this.applyBodyTypeActive(slot, bodyType);
        slot.colorSwatch.style.background = shirtColor;
        slot.progressFill.style.background = `linear-gradient(90deg, ${shirtColor}, #2ee6a8)`;
    }

    updateRacerLive(
        index: number,
        actionText: string,
        walkedSteps: number,
        remainingSteps: number,
        solutionSteps: number,
        outcome: 'playing' | 'won' | 'lost',
        isLeading = false,
        nowMs = performance.now(),
    ) {
        const slot = this.slots[index];
        if (!slot) return;
        if (actionText !== slot.lastActionText) {
            slot.lastActionText = actionText;
            slot.action.textContent = actionText;
        }
        if (outcome !== slot.lastOutcome) {
            slot.lastOutcome = outcome;
            slot.card.classList.toggle('is-winner', outcome === 'won');
            slot.card.classList.toggle('is-loser', outcome === 'lost');
        }
        const nextLeading = outcome === 'playing' && isLeading;
        if (nextLeading !== slot.lastIsLeading) {
            slot.lastIsLeading = nextLeading;
            slot.card.classList.toggle('is-leading', nextLeading);
        }

        const key = `${walkedSteps}|${remainingSteps}|${solutionSteps}|${outcome}`;
        if (key === slot.lastProgressKey) return;
        // Throttle non-terminal progress updates (~150ms) to avoid excessive DOM/layout churn
        if (outcome === 'playing' && remainingSteps > 0 && nowMs - slot.lastProgressUpdateMs < 150) {
            return;
        }
        slot.lastProgressKey = key;
        slot.lastProgressUpdateMs = nowMs;

        if (remainingSteps <= 0 || outcome === 'won') {
            slot.progressLabel.textContent = `已到终点！共走 ${walkedSteps} 步`;
            slot.progressPct.textContent = '100%';
            slot.progressFill.style.width = '100%';
        } else {
            const denom = Math.max(1, solutionSteps);
            const pct = Math.max(0, Math.min(100, ((denom - remainingSteps) / denom) * 100));
            slot.progressLabel.textContent = `已走 ${walkedSteps} 步 · 距终点 ${remainingSteps} 步`;
            slot.progressPct.textContent = `${Math.round(pct)}%`;
            slot.progressFill.style.width = `${pct.toFixed(1)}%`;
        }
    }

    private applyBodyTypeActive(slot: RacerSlotDom, bodyType: BodyType) {
        slot.currentBodyType = bodyType;
        for (const [val, btn] of slot.bodyBtns) {
            btn.classList.toggle('is-active', val === bodyType);
        }
    }

    startRoll(index: number, luckPercent: number) {
        const slot = this.slots[index];
        if (!slot) return;
        if (slot.hideTimer !== null) {
            window.clearTimeout(slot.hideTimer);
            slot.hideTimer = null;
        }
        this.updateLuck(slot, luckPercent);
        slot.card.classList.remove('is-landed');
        slot.card.classList.add('is-rolling');
        slot.result.textContent = '掷骰中 (2.0s)…';
        this.markHeadRectsDirty(260);
    }

    finishRoll(index: number, result: DiceResult) {
        const slot = this.slots[index];
        if (!slot) return;
        this.updateLuck(slot, result.luckPercent);
        slot.card.classList.remove('is-rolling');
        slot.card.classList.add('is-landed');
        this.markHeadRectsDirty(260);
        const dirText = result.direction ? DIR_LABEL[result.direction] : '死胡同';
        const optText = result.options.length >= 2 ? `${result.options.length}选1` : '单路';
        slot.result.textContent = `${optText} → ${dirText}`;

        if (slot.hideTimer !== null) window.clearTimeout(slot.hideTimer);
        slot.hideTimer = window.setTimeout(() => {
            slot.card.classList.remove('is-landed');
            slot.hideTimer = null;
        }, 2200);
    }

    private openPopover(index: number) {
        this.closePopover();
        const slot = this.slots[index];
        if (!slot) return;

        this.openSlotIndex = index;
        slot.card.classList.add('is-swap-open');
        slot.swapBtn.setAttribute('aria-expanded', 'true');
        slot.popover.innerHTML = '';

        const header = document.createElement('div');
        header.className = 'dice-swap-header';
        header.textContent = `为 ${slot.title.textContent} 更换 AI`;
        slot.popover.append(header);

        const bots = this.getRegisteredBots();
        for (const bot of bots) {
            const btn = this.createOptionButton(bot.name, bot.author, bot.personality || bot.description, false, () => {
                this.closePopover();
                this.onSelectBot?.(index, { bot });
            });
            slot.popover.append(btn);
        }

        // Append 2 extra built-in ExplorerAI entries with random personality & random name
        const divider = document.createElement('div');
        divider.className = 'dice-swap-divider';
        divider.textContent = '随机性格分身（自带 AI）';
        slot.popover.append(divider);

        for (let r = 0; r < 2; r++) {
            const randPersonality = PERSONALITY_IDS[Math.floor(Math.random() * PERSONALITY_IDS.length)];
            const randBot = new ExplorerAI(randPersonality);
            const randParams = characterParamsFromHex(randomCharacterHex(), 'auto');
            const randName = generateRacerName(randParams, index + r + 1);
            const btn = this.createOptionButton(
                randName,
                '随机分身',
                `性格：${randBot.personality} · ${randBot.name}`,
                true,
                () => {
                    this.closePopover();
                    this.onSelectBot?.(index, {
                        bot: randBot,
                        params: randParams,
                        customName: randName,
                    });
                },
            );
            slot.popover.append(btn);
        }

        slot.popover.classList.add('is-open');
        this.positionPopover(slot);
    }

    private positionPopover(slot: RacerSlotDom) {
        const cardRect = slot.card.getBoundingClientRect();
        const popoverHeight = Math.min(320, slot.popover.scrollHeight || 320);
        const top = Math.max(12, Math.min(cardRect.top, window.innerHeight - popoverHeight - 12));
        const right = Math.max(12, window.innerWidth - cardRect.left + 10);
        slot.popover.style.top = `${Math.round(top)}px`;
        slot.popover.style.right = `${Math.round(right)}px`;
    }

    private closePopover() {
        if (this.openSlotIndex === null) return;
        const slot = this.slots[this.openSlotIndex];
        if (slot) {
            slot.card.classList.remove('is-swap-open');
            slot.popover.classList.remove('is-open');
            slot.swapBtn.setAttribute('aria-expanded', 'false');
        }
        this.openSlotIndex = null;
    }

    private createOptionButton(
        title: string,
        badge: string,
        subtitle: string,
        isRandom: boolean,
        onClick: () => void,
    ): HTMLButtonElement {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `dice-swap-option${isRandom ? ' is-random' : ''}`;
        btn.setAttribute('role', 'option');

        const top = document.createElement('div');
        top.className = 'dice-swap-opt-top';
        const nameSpan = document.createElement('span');
        nameSpan.className = 'dice-swap-opt-name';
        nameSpan.textContent = title;
        const badgeSpan = document.createElement('span');
        badgeSpan.className = 'dice-swap-opt-badge';
        badgeSpan.textContent = badge;
        top.append(nameSpan, badgeSpan);

        const desc = document.createElement('div');
        desc.className = 'dice-swap-opt-desc';
        desc.textContent = subtitle;

        btn.append(top, desc);
        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            onClick();
        });
        return btn;
    }

    private updateLuck(slot: RacerSlotDom, luckPercent: number) {
        slot.luck.textContent = `🍀 ${luckPercent.toFixed(1)}%`;
        const ratio = Math.max(0, Math.min(1, (luckPercent - BASE_DICE_LUCK) / (MAX_DICE_LUCK - BASE_DICE_LUCK)));
        slot.luckFill.style.width = `${(18 + ratio * 82).toFixed(1)}%`;
    }
}
