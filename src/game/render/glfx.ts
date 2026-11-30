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
  /** Fogo da sequência 0..1 (chamas nas bordas e embaixo, calor ondulando a imagem). */
  fire?: number;
  /** Rajada de fogo 0..1 ao subir de nível (as chamas sobem mais por um instante). */
  fireKick?: number;
  /** Tempo de parede (s), para animar as chamas. */
  time?: number;
  /** Movimento reduzido: chamas paradas (sem ondulação). */
  still?: boolean;
  /** Geometria da pista em coordenadas 0..1 (y de baixo para cima): [yZona, meiaLarguraZona, yTopo, meiaLarguraTopo]. */
  track?: [number, number, number, number];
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

// Chamas procedurais (ruído fractal subindo), em baixa resolução: o fogo é macio, então 1/3 da tela basta.
// Nascem na base da tela e sobem pelas laterais, fora das pistas; na base só até abaixo da zona de acerto.
const FIRE = `
precision mediump float;
varying vec2 uv;
uniform float fire;
uniform float kick;
uniform float time;
uniform float aspect;
uniform vec3 tint;
uniform vec4 track; // zona de acerto: y, meia-largura; topo da pista: y, meia-largura (coordenadas 0..1)
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int k = 0; k < 4; k++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}
vec3 ramp(float k) {
  // brasa → vermelho → laranja → amarelo → branco; no fogo máximo o núcleo puxa para a cor da música
  vec3 c = mix(vec3(0.0), vec3(0.85, 0.08, 0.02), smoothstep(0.0, 0.35, k));
  c = mix(c, vec3(1.0, 0.45, 0.05), smoothstep(0.3, 0.6, k));
  c = mix(c, vec3(1.0, 0.85, 0.35), smoothstep(0.55, 0.85, k));
  c = mix(c, mix(vec3(1.0), tint * 0.6 + 0.6, smoothstep(0.85, 1.0, fire)), smoothstep(0.8, 1.0, k));
  return c;
}
void main() {
  if (fire < 0.005) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float x = uv.x, y = uv.y;
  float lift = fire * (1.0 + kick * 0.6);
  // fora da pista: as chamas sobem pelas bordas, acompanhando a perspectiva da pista
  float halfW = mix(track.y, track.w, clamp((y - track.x) / max(0.05, track.z - track.x), -0.8, 1.2));
  float outside = abs(x - 0.5) - halfW;
  // as chamas lambem a borda da pista (trilho e um pouco da pista de fora), mas não chegam ao centro
  float sideMask = smoothstep(-0.07, 0.02, outside);
  vec2 q = vec2(x * 5.0 * aspect, y * 3.2 - time * 1.9);
  float n = fbm(q + vec2(0.0, fbm(q * 0.7 + time * 0.25) * 1.4));
  // chama: forte perto da base, recortada pelo ruído, afinando para cima
  float hS = 0.25 + 0.6 * lift;
  float kS = clamp(((hS - y) / hS + (n - 0.5) * 1.1) * 1.4, 0.0, 1.0) * sideMask;
  // horizonte em chamas: uma parede de fogo atrás do fim da pista (de onde as teclas nascem)
  float hT = 0.04 + 0.11 * lift;
  float topMask = smoothstep(track.z - 0.03, track.z + 0.01, y);
  float kT = clamp(((track.z + hT - y) / hT + (n - 0.5) * 1.3) * 1.3, 0.0, 1.0) * topMask * smoothstep(0.15, 0.45, fire) * 0.85;
  // na base, por toda a largura, mas só abaixo da zona de acerto (as teclas ficam sempre legíveis)
  float hB = min(track.x - 0.08, 0.03 + 0.12 * lift);
  float kB = clamp(((hB - y) / max(hB, 0.02) + (n - 0.5) * 0.9) * 1.2, 0.0, 1.0);
  float k = max(max(kS, kB), kT);
  // línguas de fogo que se soltam pelas bordas
  float tongue = fbm(vec2(x * 9.0, y * 2.0 - time * 2.6)) * sideMask * smoothstep(hS * 1.5, hS * 0.5, y);
  k = max(k, tongue * 0.8 * lift);
  k = smoothstep(0.04, 0.95, k);
  vec3 c = ramp(k) * k * (0.8 + 0.7 * fire);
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
uniform sampler2D fireTex;
uniform float fire;
uniform float haze;
uniform float time;
void main() {
  vec2 d = uv - 0.5;
  float r2 = dot(d, d);
  // calor: a imagem ondula onde há chama (só perto das chamas; as notas no centro ficam firmes)
  vec3 fl = texture2D(fireTex, uv).rgb;
  float fk = dot(fl, vec3(0.33));
  vec2 wav = vec2(sin(uv.y * 60.0 - time * 9.0), cos(uv.x * 40.0 + time * 7.0)) * haze * fk;
  vec2 st = uv + wav;
  // aberração cromática só nas bordas (o centro, onde estão as notas, fica nítido)
  vec2 off = d * aberr * r2;
  vec3 c;
  c.r = texture2D(scene, st + off).r;
  c.g = texture2D(scene, st).g;
  c.b = texture2D(scene, st - off).b;
  vec3 bl = texture2D(b1, uv).rgb * 0.55 + texture2D(b2, uv).rgb * 0.8 + texture2D(b3, uv).rgb * 1.1;
  c += bl * bloom;
  // realce de cor
  float g = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(g), c, sat);
  // vinheta
  c *= 1.0 - vign * smoothstep(0.12, 0.65, r2);
  // clarão do marco, na cor da música
  c += tint * flash * (0.55 - r2 * 0.4);
  // fogo por cima (luz somada, como chama de verdade) e brilho quente nas bordas da tela
  c += fl * 1.15;
  float edge = smoothstep(0.1, 0.32, r2) * fire;
  c += vec3(1.0, 0.38, 0.06) * edge * 0.22;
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
  private progs: Record<'bright' | 'blur' | 'final' | 'fire', WebGLProgram>;
  private scene: WebGLTexture;
  private levels: { a: Target; b: Target }[] = [];
  private fireT: Target | null = null;
  private fireCleared = false;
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
    this.progs = { bright: this.prog(BRIGHT), blur: this.prog(BLUR), final: this.prog(FINAL), fire: this.prog(FIRE) };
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
    if (this.fireT) {
      gl.deleteFramebuffer(this.fireT.fb);
      gl.deleteTexture(this.fireT.tex);
    }
    this.fireT = this.target(Math.max(8, Math.round(w / 3)), Math.max(8, Math.round(h / 3)));
    this.fireCleared = false;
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
          gl.uniform1f(u('threshold'), 0.95 - h * 0.06);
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
    const fire = Math.max(0, Math.min(1, p.fire ?? 0));
    const time = p.still ? 0 : (p.time ?? 0) % 1000;
    // fogo do sombreador só se pedido (o jogo agora usa o fogo de partículas): sem pedido, nem roda o passo
    if (fire > 0.005 || !this.fireCleared) this.draw(this.progs.fire, this.fireT, (u) => {
      this.fireCleared = fire <= 0.005;
      gl.uniform1f(u('fire'), fire);
      gl.uniform1f(u('kick'), p.fireKick ?? 0);
      gl.uniform1f(u('time'), time);
      gl.uniform1f(u('aspect'), this.W / Math.max(1, this.H));
      gl.uniform3f(u('tint'), t[0], t[1], t[2]);
      const tr = p.track ?? [0.28, 0.45, 0.75, 0.22];
      gl.uniform4f(u('track'), tr[0], tr[1], tr[2], tr[3]);
    });
    this.draw(this.progs.final, null, (u) => {
      this.bind(0, this.scene);
      this.bind(1, this.levels[0].a.tex);
      this.bind(2, this.levels[1].a.tex);
      this.bind(3, this.levels[2].a.tex);
      gl.uniform1i(u('scene'), 0);
      gl.uniform1i(u('b1'), 1);
      gl.uniform1i(u('b2'), 2);
      gl.uniform1i(u('b3'), 3);
      this.bind(4, this.fireT!.tex);
      gl.uniform1i(u('fireTex'), 4);
      gl.uniform1f(u('fire'), fire);
      gl.uniform1f(u('haze'), p.still || p.reduceFlash ? 0 : 0.004);
      gl.uniform1f(u('time'), time);
      gl.uniform1f(u('bloom'), 0.3 + h * 0.3 + p.pump * h * 0.12);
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
    if (this.fireT) {
      gl.deleteFramebuffer(this.fireT.fb);
      gl.deleteTexture(this.fireT.tex);
      this.fireT = null;
    }
    gl.deleteTexture(this.scene);
    this.W = this.H = 0;
  }
}

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
