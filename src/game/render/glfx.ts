// Pós-processamento em WebGL por cima do desenho do campo (Canvas 2D): bloom em vários níveis (o brilho
// "vaza" das teclas, das luzes e dos textos), aberração cromática nas bordas, vinheta, realce de cor e
// clarão dos marcos. O campo continua sendo desenhado no Canvas 2D; aqui ele vira textura e ganha luz.
// Se o aparelho não tiver WebGL, o jogo segue sem estes efeitos.

export interface FxParams {
  /** Febre da sequência 0..1: mais bloom e mais cor. */
  heat: number;
  /** Clarão momentâneo 0..1 (marco de sequência, fase nova). */
  flash: number;
  /** Cor do clarão e do brilho (hex). */
  tint: string;
  /** Pulso da batida 0..1. */
  pump: number;
  reduceFlash: boolean;
}

const VS = `
attribute vec2 p;
varying vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const BRIGHT = `
precision mediump float;
varying vec2 uv;
uniform sampler2D src;
uniform float threshold;
uniform float knee;
void main() {
  vec3 c = texture2D(src, uv).rgb;
  // a pista é clara mas sem cor: o que conta como luz é o que é claro E saturado, ou branco puro
  float mx = max(max(c.r, c.g), c.b);
  float mn = min(min(c.r, c.g), c.b);
  float l = mx * 0.55 + (mx - mn) * 0.9 + step(0.985, mn) * 0.5;
  // corte suave: só o que é claro e saturado vira luz
  float soft = clamp((l - threshold + knee) / (2.0 * knee), 0.0, 1.0);
  soft = soft * soft * knee * 2.0;
  float w = max(soft, l - threshold) / max(l, 1e-4);
  gl_FragColor = vec4(c * w, 1.0);
}`;

const BLUR = `
precision mediump float;
varying vec2 uv;
uniform sampler2D src;
uniform vec2 dir;
void main() {
  vec3 c = texture2D(src, uv).rgb * 0.2270270270;
  c += texture2D(src, uv + dir * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(src, uv - dir * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(src, uv + dir * 3.2307692308).rgb * 0.0702702703;
  c += texture2D(src, uv - dir * 3.2307692308).rgb * 0.0702702703;
  gl_FragColor = vec4(c, 1.0);
}`;

const FINAL = `
precision mediump float;
varying vec2 uv;
uniform sampler2D scene;
uniform sampler2D b1;
uniform sampler2D b2;
uniform sampler2D b3;
uniform float bloom;
uniform float aberr;
uniform float vign;
uniform float sat;
uniform vec3 tint;
uniform float flash;
void main() {
  vec2 d = uv - 0.5;
  float r2 = dot(d, d);
  // aberração cromática só nas bordas (o centro, onde estão as notas, fica nítido)
  vec2 off = d * aberr * r2;
  vec3 c;
  c.r = texture2D(scene, uv + off).r;
  c.g = texture2D(scene, uv).g;
  c.b = texture2D(scene, uv - off).b;
  vec3 bl = texture2D(b1, uv).rgb * 0.55 + texture2D(b2, uv).rgb * 0.8 + texture2D(b3, uv).rgb * 1.1;
  c += bl * bloom;
  // realce de cor
  float g = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(g), c, sat);
  // vinheta
  c *= 1.0 - vign * smoothstep(0.12, 0.65, r2);
  // clarão do marco, na cor da música
  c += tint * flash * (0.55 - r2 * 0.4);
  gl_FragColor = vec4(c, 1.0);
}`;

interface Target {
  fb: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

export class PostFX {
  private gl: WebGLRenderingContext;
  private progs: Record<'bright' | 'blur' | 'final', WebGLProgram>;
  private scene: WebGLTexture;
  private levels: { a: Target; b: Target }[] = [];
  private W = 0;
  private H = 0;

  static create(canvas: HTMLCanvasElement): PostFX | null {
    try {
      const gl = canvas.getContext('webgl', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
      if (!gl) return null;
      return new PostFX(gl);
    } catch {
      return null;
    }
  }

  private constructor(gl: WebGLRenderingContext) {
    this.gl = gl;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.progs = { bright: this.prog(BRIGHT), blur: this.prog(BLUR), final: this.prog(FINAL) };
    this.scene = this.texture();
  }

  private prog(fs: string): WebGLProgram {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    return p;
  }

  private texture(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private target(w: number, h: number): Target {
    const gl = this.gl;
    const tex = this.texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex, w, h };
  }

  resize(w: number, h: number): void {
    if (w === this.W && h === this.H) return;
    this.W = w;
    this.H = h;
    const gl = this.gl;
    gl.canvas.width = w;
    gl.canvas.height = h;
    for (const l of this.levels) {
      for (const t of [l.a, l.b]) {
        gl.deleteFramebuffer(t.fb);
        gl.deleteTexture(t.tex);
      }
    }
    // três níveis de bloom: 1/4, 1/8 e 1/16 da tela (largo e macio, como lente de câmera)
    this.levels = [4, 8, 16].map((k) => {
      const lw = Math.max(8, Math.round(w / k)), lh = Math.max(8, Math.round(h / k));
      return { a: this.target(lw, lh), b: this.target(lw, lh) };
    });
  }

  private draw(prog: WebGLProgram, to: Target | null, setup: (u: (n: string) => WebGLUniformLocation | null) => void): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fb : null);
    gl.viewport(0, 0, to ? to.w : this.W, to ? to.h : this.H);
    gl.useProgram(prog);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    setup((n) => gl.getUniformLocation(prog, n));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private bind(unit: number, tex: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }

  render(src: HTMLCanvasElement, p: FxParams): void {
    const gl = this.gl;
    if (src.width !== this.W || src.height !== this.H) this.resize(src.width, src.height);
    // o desenho do campo vira textura
    this.bind(0, this.scene);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
    const h = Math.max(0, Math.min(1, p.heat));
    // brilho: parte do que é claro vira luz; com sequência alta, mais coisa brilha
    let input = this.scene;
    this.levels.forEach((lv, i) => {
      if (i === 0) {
        this.draw(this.progs.bright, lv.a, (u) => {
          this.bind(0, input);
          gl.uniform1i(u('src'), 0);
          gl.uniform1f(u('threshold'), 0.95 - h * 0.12);
          gl.uniform1f(u('knee'), 0.15);
        });
      } else {
        this.draw(this.progs.blur, lv.a, (u) => {
          this.bind(0, input);
          gl.uniform1i(u('src'), 0);
          gl.uniform2f(u('dir'), 0, 0);
        });
      }
      for (let pass = 0; pass < 2; pass++) {
        this.draw(this.progs.blur, lv.b, (u) => {
          this.bind(0, lv.a.tex);
          gl.uniform1i(u('src'), 0);
          gl.uniform2f(u('dir'), 1 / lv.a.w, 0);
        });
        this.draw(this.progs.blur, lv.a, (u) => {
          this.bind(0, lv.b.tex);
          gl.uniform1i(u('src'), 0);
          gl.uniform2f(u('dir'), 0, 1 / lv.a.h);
        });
      }
      input = lv.a.tex;
    });
    const t = hexRgb(p.tint);
    this.draw(this.progs.final, null, (u) => {
      this.bind(0, this.scene);
      this.bind(1, this.levels[0].a.tex);
      this.bind(2, this.levels[1].a.tex);
      this.bind(3, this.levels[2].a.tex);
      gl.uniform1i(u('scene'), 0);
      gl.uniform1i(u('b1'), 1);
      gl.uniform1i(u('b2'), 2);
      gl.uniform1i(u('b3'), 3);
      gl.uniform1f(u('bloom'), 0.35 + h * 0.55 + p.pump * h * 0.25);
      gl.uniform1f(u('aberr'), p.reduceFlash ? 0 : 0.003 + h * 0.008 + p.flash * 0.03);
      gl.uniform1f(u('vign'), 0.3);
      gl.uniform1f(u('sat'), 1.05 + h * 0.12);
      gl.uniform3f(u('tint'), t[0], t[1], t[2]);
      gl.uniform1f(u('flash'), p.reduceFlash ? 0 : p.flash * 0.6);
    });
  }

  /** Libera texturas e buffers (sem matar o contexto: o mesmo canvas pode ser usado de novo). */
  dispose(): void {
    const gl = this.gl;
    for (const l of this.levels) for (const t of [l.a, l.b]) {
      gl.deleteFramebuffer(t.fb);
      gl.deleteTexture(t.tex);
    }
    this.levels = [];
    gl.deleteTexture(this.scene);
    this.W = this.H = 0;
  }
}

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
