import type { MazeAIBenchmarkResult } from './ai-api';
import { benchmarkMazeAIs } from './benchmark';
import { getActiveMazeAI, listMazeAIs, setActiveMazeAI } from './registry';

/** Modal dialog for inspecting registered AIs, switching active AI, and running headless benchmarks. */
export class AIBenchmarkModal {
    private readonly backdrop: HTMLDivElement;
    private readonly listEl: HTMLDivElement;
    private readonly resultsEl: HTMLDivElement;
    private readonly sizeSelect: HTMLSelectElement;
    private readonly runBtn: HTMLButtonElement;
    private running = false;

    constructor() {
        this.backdrop = document.createElement('div');
        this.backdrop.id = 'ai-benchmark-modal';
        this.backdrop.innerHTML = `
            <div class="settings-card ai-bench-card" role="dialog" aria-modal="true" aria-label="AI 评测与切换">
                <div class="settings-header">
                    <div class="settings-title-wrap">
                        <span class="settings-icon">🤖</span>
                        <div>
                            <h2 class="settings-title">AI 观战切换与评测榜</h2>
                            <p class="settings-sub">统一在有限视野、5s 冲刺冷却与 1s 指南针约束下跑分</p>
                        </div>
                    </div>
                    <button type="button" class="settings-close" aria-label="关闭">✕</button>
                </div>

                <div class="settings-body ai-bench-body">
                    <div class="ai-section-title">已注册 AI（点击切换当前观战机器人）</div>
                    <div class="ai-bot-list" data-bot-list></div>

                    <div class="ai-bench-toolbar">
                        <label class="ai-size-label">
                            评测尺寸
                            <select class="settings-select" data-bench-size>
                                <option value="9">简单 · 9×9</option>
                                <option value="13" selected>中等 · 13×13</option>
                                <option value="17">困难 · 17×17</option>
                            </select>
                        </label>
                        <button type="button" class="settings-done ai-run-btn" data-run-bench>开始标准 5 关评测</button>
                    </div>

                    <div class="ai-bench-results" data-bench-results>
                        <div class="ai-bench-empty">点击「开始标准 5 关评测」对所有已注册 AI 进行同图跑分</div>
                    </div>
                </div>

                <div class="settings-footer">
                    <span class="settings-note">提示：可通过 src/ai/ai-api.md 的提示词让其他 AI 生成控制器</span>
                    <button type="button" class="settings-done" data-close-bench>关闭</button>
                </div>
            </div>
        `;

        this.listEl = this.backdrop.querySelector('[data-bot-list]') as HTMLDivElement;
        this.resultsEl = this.backdrop.querySelector('[data-bench-results]') as HTMLDivElement;
        this.sizeSelect = this.backdrop.querySelector('[data-bench-size]') as HTMLSelectElement;
        this.runBtn = this.backdrop.querySelector('[data-run-bench]') as HTMLButtonElement;

        const closeBtn = this.backdrop.querySelector('.settings-close') as HTMLButtonElement;
        const doneBtn = this.backdrop.querySelector('[data-close-bench]') as HTMLButtonElement;
        const close = () => this.close();
        closeBtn.addEventListener('click', close);
        doneBtn.addEventListener('click', close);
        this.backdrop.addEventListener('click', (e) => {
            if (e.target === this.backdrop) close();
        });

        this.runBtn.addEventListener('click', () => {
            void this.runBenchmark();
        });

        document.body.appendChild(this.backdrop);
    }

    get isOpen(): boolean {
        return this.backdrop.classList.contains('is-open');
    }

    open() {
        this.renderBotList();
        this.backdrop.classList.add('is-open');
    }

    close() {
        this.backdrop.classList.remove('is-open');
    }

    private renderBotList() {
        const bots = listMazeAIs();
        const activeId = getActiveMazeAI().id;
        this.listEl.innerHTML = '';

        for (const bot of bots) {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = `ai-bot-item${bot.id === activeId ? ' is-active' : ''}`;
            item.innerHTML = `
                <div class="ai-bot-main">
                    <strong>${this.escapeHtml(bot.name)}</strong>
                    <span class="ai-bot-author">实现者：${this.escapeHtml(bot.author)}</span>
                </div>
                <div class="ai-bot-desc">${this.escapeHtml(bot.description)}</div>
            `;
            item.addEventListener('click', () => {
                setActiveMazeAI(bot.id);
                this.renderBotList();
            });
            this.listEl.appendChild(item);
        }
    }

    private async runBenchmark() {
        if (this.running) return;
        this.running = true;
        this.runBtn.disabled = true;
        this.runBtn.textContent = '评测中…';
        this.resultsEl.innerHTML = '<div class="ai-bench-empty">正在运行 5 张标准迷宫种子评测…</div>';

        // Yield a frame so the loading text renders before synchronous-heavy simulation.
        await new Promise((resolve) => setTimeout(resolve, 20));

        try {
            const size = Number(this.sizeSelect.value) || 13;
            const results = await benchmarkMazeAIs(listMazeAIs(), { size });
            this.renderResults(results);
        } finally {
            this.running = false;
            this.runBtn.disabled = false;
            this.runBtn.textContent = '开始标准 5 关评测';
        }
    }

    private renderResults(results: MazeAIBenchmarkResult[]) {
        if (results.length === 0) {
            this.resultsEl.innerHTML = '<div class="ai-bench-empty">暂无已注册 AI</div>';
            return;
        }
        const rows = results
            .map(
                (r, idx) => `
                <tr>
                    <td>#${idx + 1}</td>
                    <td>
                        <div class="ai-tbl-name">${this.escapeHtml(r.name)}</div>
                        <div class="ai-tbl-author">${this.escapeHtml(r.author)}</div>
                    </td>
                    <td>${r.clearedRuns}/${r.totalRuns}</td>
                    <td>${r.avgGameTime.toFixed(1)}s</td>
                    <td>${r.avgSteps.toFixed(1)} <small>(${r.pathRatio.toFixed(2)}×)</small></td>
                    <td>${r.avgCompassUses.toFixed(1)} / ${r.avgDashUses.toFixed(1)}</td>
                </tr>`,
            )
            .join('');

        this.resultsEl.innerHTML = `
            <table class="ai-bench-table">
                <thead>
                    <tr>
                        <th>排名</th>
                        <th>AI / 实现者</th>
                        <th>通关</th>
                        <th>均时</th>
                        <th>均步 (效率)</th>
                        <th>指南针 / 冲刺</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        `;
    }

    private escapeHtml(text: string): string {
        return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
    }
}
