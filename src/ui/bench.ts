import { t, type Key } from '../i18n';
import { el, tx } from './dom';

/** The band shown during the benchmark tour: where the koi is, how long is left, and a stop button. */
export class BenchBar {
  private box = el('div', 'bench');
  private line = el('div', 'bench-line');
  private bar = el('div', 'bench-fill');
  private stopBtn = el('button', 'pill');

  constructor(parent: HTMLElement, onStop: () => void) {
    const head = el('div', 'bench-head');
    head.append(tx('bench.title', 'b'), this.stopBtn);
    this.stopBtn.append(tx('bench.stop'));
    this.stopBtn.onclick = onStop;
    const track = el('div', 'bench-track');
    track.appendChild(this.bar);
    this.box.append(head, this.line, track);
    parent.appendChild(this.box);
  }

  show(on: boolean) { this.box.classList.toggle('on', on); }

  set(i: number, total: number, biome: string, season: number, time: number, weather: string, left: number) {
    const S = ['season.spring', 'season.summer', 'season.autumn', 'season.winter'] as const;
    const T = ['time.dawn', 'time.day', 'time.dusk', 'time.night'] as const;
    const m = Math.floor(left / 60), s = Math.round(left % 60);
    const area = t(('biome.' + (biome === 'frost' && season !== 3 ? 'frostThaw' : biome)) as Key);
    this.line.textContent = `${i + 1}/${total} · ${area} · ${t(S[season])} · ${t(T[time])} · ${t(('weather.' + weather) as Key)} · ${t('bench.left').replace('{t}', `${m}:${String(s).padStart(2, '0')}`)}`;
    this.bar.style.width = ((i + 1) / total) * 100 + '%';
  }
}
