import { Component, ElementRef, effect, forwardRef, input, signal, viewChild } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

/** Lado da área de ajuste na tela (px CSS) e da foto salva (px). */
const STAGE = 224;
const OUTPUT = 256;
/** Tamanho máximo aceito pelo servidor (caracteres da data URL). */
const MAX_LENGTH = 150_000;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 4;

/**
 * Foto opcional de uma conta ou cartão (ex.: logo ou bandeira do banco), no lugar do ícone.
 * O usuário escolhe a imagem, ajusta o tamanho (zoom) e a posição (arrastando) num quadro, e a foto
 * é reduzida no próprio navegador para 256×256 antes de ir ao servidor. Valor: data URL ou `null`.
 */
@Component({
  selector: 'gef-photo-picker',
  host: { class: 'block' },
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => PhotoPicker), multi: true }],
  template: `
    <input #file type="file" accept="image/*" class="sr-only" tabindex="-1" aria-hidden="true" (change)="onFile($event)" />
    @if (source()) {
      <div class="space-y-3" data-testid="photo-editor">
        <p class="text-caption text-gefinc-muted">Arraste a imagem para posicionar e use o controle para mudar o tamanho.</p>
        <canvas
          #stage
          class="gef-photo-stage"
          [style.width.px]="stageSize"
          [style.height.px]="stageSize"
          (pointerdown)="startDrag($event)"
          (pointermove)="drag($event)"
          (pointerup)="endDrag($event)"
          (pointercancel)="endDrag($event)"
          (wheel)="onWheel($event)"
          aria-label="Área de ajuste da foto"
        ></canvas>
        <label class="flex items-center gap-3 text-caption text-gefinc-muted" style="max-width: 224px">
          <span>Tamanho</span>
          <input
            type="range"
            class="flex-1"
            [min]="minZoom"
            [max]="maxZoom"
            step="0.01"
            [value]="zoom()"
            (input)="setZoom($any($event.target).valueAsNumber)"
            aria-label="Tamanho da imagem"
            data-testid="photo-zoom"
          />
        </label>
        @if (error(); as message) {
          <p class="gef-field-error" role="alert">{{ message }}</p>
        }
        <div class="flex flex-wrap gap-2">
          <button type="button" class="gef-btn-sm" (click)="center()">Centralizar</button>
          <button type="button" class="gef-btn-sm" (click)="cancelEdit()">Cancelar</button>
          <button type="button" class="gef-btn-primary" (click)="apply()" data-testid="photo-apply">Usar esta foto</button>
        </div>
      </div>
    } @else {
      <div class="flex flex-wrap items-center gap-3">
        @if (value(); as photo) {
          <img [src]="photo" alt="Foto escolhida" class="gef-photo-preview" [style.background-color]="background()" data-testid="photo-preview" />
          <button type="button" class="gef-btn-sm" [disabled]="disabled()" (click)="file.click()">Trocar foto</button>
          <button type="button" class="gef-btn-sm" [disabled]="disabled()" (click)="remove()" data-testid="photo-remove">Remover foto</button>
        } @else {
          <button type="button" class="gef-btn-sm" [disabled]="disabled()" (click)="file.click()" data-testid="photo-choose">
            Escolher uma foto
          </button>
          <span class="text-caption text-gefinc-muted">Ex.: o logo ou a bandeira do banco. Fica no lugar do ícone.</span>
        }
      </div>
      @if (error(); as message) {
        <p class="gef-field-error" role="alert">{{ message }}</p>
      }
    }
  `,
})
export class PhotoPicker implements ControlValueAccessor {
  /** Cor de fundo da conta, mostrada atrás de logos com transparência. */
  readonly background = input<string | null>(null);

  protected readonly stageSize = STAGE;
  protected readonly minZoom = MIN_ZOOM;
  protected readonly maxZoom = MAX_ZOOM;
  protected readonly value = signal<string | null>(null);
  protected readonly disabled = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Imagem em ajuste (escolhida agora, ainda não aplicada). */
  protected readonly source = signal<HTMLImageElement | null>(null);
  protected readonly zoom = signal(1);
  private readonly offset = signal({ x: 0, y: 0 });
  private dragFrom: { x: number; y: number; ox: number; oy: number } | null = null;

  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('file');
  private readonly stage = viewChild<ElementRef<HTMLCanvasElement>>('stage');

  private onChange: (value: string | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  constructor() {
    effect(() => {
      const canvas = this.stage()?.nativeElement;
      const image = this.source();
      const zoom = this.zoom();
      const offset = this.offset();
      const background = this.background();
      if (!canvas || !image) {
        return;
      }
      const ratio = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.round(STAGE * ratio);
      canvas.height = Math.round(STAGE * ratio);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (background) {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      this.draw(ctx, image, canvas.width / STAGE, zoom, offset);
    });
  }

  writeValue(value: string | null): void {
    this.value.set(value ?? null);
    this.source.set(null);
    this.error.set(null);
  }

  registerOnChange(fn: (value: string | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.disabled.set(disabled);
  }

  protected onFile(event: Event): void {
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    target.value = '';
    if (!file) {
      return;
    }
    this.error.set(null);
    if (!file.type.startsWith('image/')) {
      this.error.set('Escolha um arquivo de imagem (JPG, PNG ou WebP).');
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      this.zoom.set(1);
      this.offset.set({ x: 0, y: 0 });
      this.source.set(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      this.error.set('Não foi possível abrir esta imagem. Tente outra.');
    };
    image.src = url;
  }

  /** Desenha a imagem: em zoom 1 ela cobre o quadro inteiro; menor que 1 cabe com folga. */
  private draw(
    ctx: CanvasRenderingContext2D,
    image: HTMLImageElement,
    scaleToPixels: number,
    zoom: number,
    offset: { x: number; y: number },
  ): void {
    const cover = Math.max(STAGE / image.naturalWidth, STAGE / image.naturalHeight);
    const scale = cover * zoom * scaleToPixels;
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    const cx = (STAGE / 2 + offset.x) * scaleToPixels;
    const cy = (STAGE / 2 + offset.y) * scaleToPixels;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, cx - width / 2, cy - height / 2, width, height);
  }

  protected setZoom(value: number): void {
    if (Number.isFinite(value)) {
      this.zoom.set(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)));
    }
  }

  protected onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.setZoom(this.zoom() * (event.deltaY < 0 ? 1.08 : 1 / 1.08));
  }

  protected startDrag(event: PointerEvent): void {
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
    const { x, y } = this.offset();
    this.dragFrom = { x: event.clientX, y: event.clientY, ox: x, oy: y };
  }

  protected drag(event: PointerEvent): void {
    if (!this.dragFrom) {
      return;
    }
    event.preventDefault();
    const limit = STAGE;
    const clamp = (v: number) => Math.max(-limit, Math.min(limit, v));
    this.offset.set({
      x: clamp(this.dragFrom.ox + event.clientX - this.dragFrom.x),
      y: clamp(this.dragFrom.oy + event.clientY - this.dragFrom.y),
    });
  }

  protected endDrag(event: PointerEvent): void {
    (event.target as HTMLElement).releasePointerCapture?.(event.pointerId);
    this.dragFrom = null;
  }

  protected center(): void {
    this.offset.set({ x: 0, y: 0 });
  }

  protected cancelEdit(): void {
    this.source.set(null);
    this.error.set(null);
  }

  /** Gera a foto final (256×256): WebP; sem suporte, PNG; grande demais, JPEG com fundo branco. */
  protected apply(): void {
    const image = this.source();
    if (!image) {
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = OUTPUT;
    canvas.height = OUTPUT;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      this.error.set('Seu navegador não conseguiu preparar a foto.');
      return;
    }
    this.draw(ctx, image, OUTPUT / STAGE, this.zoom(), this.offset());
    let data = canvas.toDataURL('image/webp', 0.85);
    if (!data.startsWith('data:image/webp')) {
      data = canvas.toDataURL('image/png');
    }
    if (data.length > MAX_LENGTH) {
      const flat = document.createElement('canvas');
      flat.width = OUTPUT;
      flat.height = OUTPUT;
      const flatCtx = flat.getContext('2d')!;
      flatCtx.fillStyle = '#FFFFFF';
      flatCtx.fillRect(0, 0, OUTPUT, OUTPUT);
      flatCtx.drawImage(canvas, 0, 0);
      data = flat.toDataURL('image/jpeg', 0.8);
    }
    if (data.length > MAX_LENGTH) {
      this.error.set('A foto ficou grande demais. Tente outra imagem.');
      return;
    }
    this.source.set(null);
    this.update(data);
  }

  protected remove(): void {
    this.update(null);
  }

  private update(value: string | null): void {
    this.value.set(value);
    this.error.set(null);
    this.onChange(value);
    this.onTouched();
  }

  /** Abre a escolha de arquivo (usado por quem embute o componente). */
  open(): void {
    this.fileInput()?.nativeElement.click();
  }
}
