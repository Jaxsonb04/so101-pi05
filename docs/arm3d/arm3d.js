// SO-101 follower arm. Drawing style after Anatomy (MIT, github.com/wheresryan22/anatomy).
(() => {
  'use strict';

  const RAD = Math.PI / 180;
  const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const identity = () => [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  const translate = (x, y, z) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1];

  function multiply(a, b) {
    const out = new Array(16);
    for (let col = 0; col < 16; col += 4) {
      for (let row = 0; row < 4; row++) {
        out[col + row] = a[row] * b[col] + a[row + 4] * b[col + 1]
          + a[row + 8] * b[col + 2] + a[row + 12] * b[col + 3];
      }
    }
    return out;
  }

  function point(m, [x, y, z]) {
    return [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
    ];
  }

  function worldMatrices(joints, angles) {
    const world = [identity()];
    for (const [i, { at, axis }] of joints.entries()) {
      const length = Math.hypot(...axis);
      const [x, y, z] = axis.map(value => value / length);
      const angle = angles[i] * RAD;
      const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
      const rotation = [
        t*x*x+c, t*x*y+s*z, t*x*z-s*y, 0,
        t*x*y-s*z, t*y*y+c, t*y*z+s*x, 0,
        t*x*z+s*y, t*y*z-s*x, t*z*z+c, 0,
        0, 0, 0, 1,
      ];
      const about = multiply(translate(...at), multiply(rotation, translate(...at.map(v => -v))));
      world.push(multiply(world[i], about));
    }
    return world;
  }

  const meshVertex = `#version 300 es
  layout(location=0) in vec3 position;
  layout(location=1) in vec3 normal;
  uniform mat4 model, camera;
  uniform vec3 right, up, toward;
  out vec3 viewNormal;
  void main() {
    vec3 n = mat3(model) * normal;
    viewNormal = vec3(dot(n, right), dot(n, up), dot(n, toward));
    gl_Position = camera * model * vec4(position, 1.);
  }`;

  const meshFragment = `#version 300 es
  precision highp float;
  in vec3 viewNormal;
  uniform vec3 color, paper, accent, right, up, toward;
  uniform float partId, lit, hot, dark;
  layout(location=0) out vec4 surface;
  layout(location=1) out vec4 shape;
  void main() {
    vec3 n = normalize(viewNormal);
    if (n.z < 0.) n = -n;
    vec3 world = n.x * right + n.y * up + n.z * toward;
    float top = .5 + .5 * world.z, side = .5 + .5 * n.x;
    float shade = mix(.80, 1., smoothstep(.45, 1., top))
      - .10 * side * (1. - smoothstep(.5, .98, top))
      - .06 * (1. - smoothstep(0., .5, top));
    vec3 quiet = paper * mix(.86, 1., shade);
    float shine = pow(max(0., dot(n, normalize(vec3(-.4, .7, .6)))), 8.);
    vec3 shaded = color * shade + (.04 + dark * .08) + .09 * shine;
    surface = vec4(mix(mix(quiet, shaded, lit), accent, hot), 1.);
    shape = vec4(partId / 255., mix(.22, .86, lit), n.xy * .5 + .5);
  }`;

  const screenVertex = `#version 300 es
  void main() {
    vec2 corner = vec2((gl_VertexID == 1) ? 3. : -1., (gl_VertexID == 2) ? 3. : -1.);
    gl_Position = vec4(corner, 0., 1.);
  }`;

  const edgeFragment = `#version 300 es
  precision highp float;
  uniform sampler2D colors, shapes;
  uniform highp sampler2D depths;
  uniform vec3 ink;
  uniform float span;
  out vec4 pixel;
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy), limit = textureSize(colors, 0) - 1;
    vec4 shape = texelFetch(shapes, p, 0);
    float z = texelFetch(depths, p, 0).r;
    ivec2 steps[4] = ivec2[](ivec2(1,0), ivec2(-1,0), ivec2(0,1), ivec2(0,-1));
    float edge = 0.;
    float dz[4];
    bool samePart = shape.r > 0.;
    for (int i = 0; i < 4; i++) {
      ivec2 q = clamp(p + steps[i], ivec2(0), limit);
      vec4 other = texelFetch(shapes, q, 0);
      float oz = texelFetch(depths, q, 0).r;
      dz[i] = oz - z;
      if (abs(other.r - shape.r) > .001) {
        samePart = false;
        vec4 front = oz < z ? other : shape;
        if (front.r > 0.) edge = max(edge, front.g);
      } else if (shape.r > 0.) {
        vec2 a = shape.ba * 2. - 1., b = other.ba * 2. - 1.;
        float similarity = dot(a,b) + sqrt(max(0.,1.-dot(a,a)) * max(0.,1.-dot(b,b)));
        edge = max(edge, shape.g * .65 * (1. - smoothstep(.70, .86, similarity)));
      }
    }
    if (samePart && max(abs(dz[0] + dz[1]), abs(dz[2] + dz[3])) * span > 4.) {
      edge = max(edge, shape.g * .8);
    }
    pixel = vec4(mix(texelFetch(colors, p, 0).rgb, ink, edge), 1.);
  }`;

  const DEFAULT_THEME = {
    bg: [.85, .81, .76], paper: [.91, .87, .82], ink: [.15, .12, .10],
    accent: [.68, .33, .19], dark: 0,
  };
  const COLORS = { print: [.30, .28, .26], servo: [.45, .39, .34], disc: [.62, .55, .48] };
  const gripperAngle = value => -10 + 1.10 * value;
  const VIEWS = { replay: [64, 26], rest: [52, 20], reach: [68, 18] };

  function bounds(points) {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (const p of points) {
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis], p[axis]);
        high[axis] = Math.max(high[axis], p[axis]);
      }
    }
    return { low, high };
  }

  const cornersOf = (low, high) => Array.from({ length: 8 }, (_, k) =>
    low.map((x, axis) => (k & (1 << axis)) ? high[axis] : x));

  async function load(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Could not load ' + url);
    return response.json();
  }

  function meshParts(data) {
    const bin = Uint8Array.from(atob(data.bin), char => char.charCodeAt(0)).buffer;
    return data.parts.map((part, i) => {
      const { n, l, m, v, f, o, b } = part;
      const indexOffset = o + v * 9 + v % 2;
      const link = l === 0 ? 'base' : data.joints[l - 1].name;
      const cameraMount = n === 'Fixed jaw and camera mount';
      const hardware = m !== 'print';
      const joint = hardware ? n.split(', ')[1] : link;
      const group = cameraMount ? 'camera_mount' : hardware ? 'servos' : link;
      const center = b.slice(0, 3).map((x, axis) => (x + b[axis + 3]) / 2);
      const lateral = hardware ? (m === 'disc' ? -39 : -24) : 12;
      return {
        id: i + 1, link: l, group, groups: [group, joint, hardware ? 'servos' : 'printed'],
        color: COLORS[m],
        positions: Float32Array.from(new Int16Array(bin, o, v * 3), x => x / 40),
        normals: new Int8Array(bin, o + v * 6, v * 3),
        indices: new Uint16Array(bin, indexOffset, f * 3),
        corners: cornersOf(b.slice(0, 3), b.slice(3)),
        spread: [(center[0] - 40) * .12, lateral, (center[2] - 35) * .16],
      };
    });
  }

  function replayBounds(data, parts, track) {
    function* points() {
      // The camera stays still across the replay. Sample the sweep and leave room around it.
      for (let i = 0; i < track.samples.length; i += 3) {
        const joints = track.samples[i].slice();
        joints[5] = gripperAngle(joints[5]);
        const matrices = worldMatrices(data.joints, joints);
        for (const part of parts) {
          for (const corner of part.corners) yield point(matrices[part.link], corner);
        }
      }
    }
    const { low, high } = bounds(points());
    return cornersOf(low, high);
  }

  function partMatrices(joints, parts, angles, apart) {
    const world = worldMatrices(joints, angles);
    if (!apart) return parts.map(part => world[part.link]);
    const offsets = [[0, 0, 0]];
    for (const [i, joint] of joints.entries()) {
      const previous = joints[i - 1]?.at ?? [0, 0, 0];
      const a = point(world[i], joint.at), b = point(world[i], previous);
      const gap = 23 * apart / Math.hypot(...a.map((x, axis) => x - b[axis]));
      offsets.push(offsets[i].map((x, axis) => x + gap * (a[axis] - b[axis])));
    }
    return parts.map(({ link, spread }) => multiply(
      translate(...offsets[link]),
      multiply(world[link], translate(...spread.map(x => x * apart))),
    ));
  }

  function createRenderer(gl, parts) {
    const cleanup = [];
    const keep = (type, item) => {
      cleanup.push(() => gl['delete' + type](item));
      return item;
    };
    let targets, width, height;
    const dispose = () => {
      targets?.dispose();
      for (const remove of cleanup) remove();
    };

    function program(vertex, fragment) {
      const p = keep('Program', gl.createProgram());
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          const message = gl.getShaderInfoLog(shader);
          gl.deleteShader(shader);
          throw new Error(message || 'WebGL shader compilation failed');
        }
        gl.attachShader(p, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const uniforms = {};
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
        const { name } = gl.getActiveUniform(p, i);
        uniforms[name] = gl.getUniformLocation(p, name);
      }
      return { p, uniforms };
    }

    try {
      const surface = program(meshVertex, meshFragment);
      const edge = program(screenVertex, edgeFragment);
      const meshes = parts.map(part => {
        const vao = keep('VertexArray', gl.createVertexArray());
        gl.bindVertexArray(vao);
        function upload(target, data) {
          gl.bindBuffer(target, keep('Buffer', gl.createBuffer()));
          gl.bufferData(target, data, gl.STATIC_DRAW);
        }
        upload(gl.ARRAY_BUFFER, part.positions);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        upload(gl.ARRAY_BUFFER, part.normals);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.BYTE, true, 0, 0);
        upload(gl.ELEMENT_ARRAY_BUFFER, part.indices);
        return vao;
      });
      const screen = keep('VertexArray', gl.createVertexArray());
      gl.bindVertexArray(null);

      function resize(w, h) {
        if (targets && w === width && h === height) return;
        targets?.dispose();
        width = w;
        height = h;
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        const textures = [
          [gl.COLOR_ATTACHMENT0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
          [gl.COLOR_ATTACHMENT1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
          [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT],
        ].map(([attachment, format, channels, type]) => {
          const texture = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, channels, type, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0);
          return texture;
        });
        targets = { fb, textures, dispose() {
          gl.deleteFramebuffer(fb);
          textures.forEach(texture => gl.deleteTexture(texture));
        } };
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          targets.dispose();
          targets = null;
          throw new Error('WebGL framebuffer is incomplete');
        }
      }

      function draw(camera, matrices, theme, lit, hot) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, targets.fb);
        gl.viewport(0, 0, width, height);
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.DITHER);
        gl.clearBufferfv(gl.COLOR, 0, [...theme.bg, 1]);
        gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
        gl.clearBufferfv(gl.DEPTH, 0, [1]);
        gl.useProgram(surface.p);
        const u = surface.uniforms;
        gl.uniformMatrix4fv(u.camera, false, camera.matrix);
        gl.uniform3fv(u.right, camera.right);
        gl.uniform3fv(u.up, camera.up);
        gl.uniform3fv(u.toward, camera.toward);
        gl.uniform3fv(u.paper, theme.paper);
        gl.uniform3fv(u.accent, theme.accent);
        gl.uniform1f(u.dark, theme.dark);
        for (const [i, part] of parts.entries()) {
          gl.uniformMatrix4fv(u.model, false, matrices[i]);
          gl.uniform3fv(u.color, part.color);
          gl.uniform1f(u.partId, part.id);
          gl.uniform1f(u.lit, lit(part));
          gl.uniform1f(u.hot, hot(part));
          gl.bindVertexArray(meshes[i]);
          gl.drawElements(gl.TRIANGLES, part.indices.length, gl.UNSIGNED_SHORT, 0);
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(edge.p);
        gl.bindVertexArray(screen);
        targets.textures.forEach((texture, i) => {
          gl.activeTexture(gl.TEXTURE0 + i);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.uniform1i(edge.uniforms[['colors', 'shapes', 'depths'][i]], i);
        });
        gl.uniform3fv(edge.uniforms.ink, theme.ink);
        gl.uniform1f(edge.uniforms.span, camera.span);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      function pick(x, y) {
        const pixel = new Uint8Array(4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, targets.fb);
        gl.readBuffer(gl.COLOR_ATTACHMENT1);
        gl.readPixels(Math.floor(x * width), height - 1 - Math.floor(y * height), 1, 1,
          gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return parts[pixel[0] - 1] ?? null;
      }

      return { resize, draw, pick, dispose };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  function cameraFor(points, az, el, width, height) {
    const a = az * RAD, e = el * RAD;
    const right = [-Math.sin(a), Math.cos(a), 0];
    const up = [-Math.cos(a)*Math.sin(e), -Math.sin(a)*Math.sin(e), Math.cos(e)];
    const toward = [Math.cos(a)*Math.cos(e), Math.sin(a)*Math.cos(e), Math.sin(e)];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of points) {
      const x = dot(right, p), y = dot(up, p);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const size = 1.1 * Math.max((x1 - x0) / width, (y1 - y0) / height);
    const sx = 2 / (size * width), sy = 2 / (size * height), span = 2000;
    const matrix = [
      right[0]*sx, up[0]*sy, -toward[0]*2/span, 0,
      right[1]*sx, up[1]*sy, -toward[1]*2/span, 0,
      right[2]*sx, up[2]*sy, -toward[2]*2/span, 0,
      -(x0+x1)*sx/2, -(y0+y1)*sy/2, 0, 1,
    ];
    return { matrix, right, up, toward, span };
  }

  async function mount(canvas, opt = {}) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
    if (!gl) throw new Error('webgl2');
    const [data, track] = await Promise.all([load(opt.data || 'arm.json'), load(opt.track || 'track.json')]);
    const parts = meshParts(data);
    const sweep = replayBounds(data, parts, track);
    const duration = (track.samples.length - 1) / track.hz;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const events = new AbortController();
    const { signal } = events;
    const original = { touchAction: canvas.style.touchAction, cursor: canvas.style.cursor };
    const addTabStop = !canvas.hasAttribute('tabindex');
    let renderer = createRenderer(gl, parts);
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    let theme = { ...DEFAULT_THEME, ...opt.theme };
    let time = 0, playing = !reduced.matches, lastTime = null, raf = null;
    let seen = false, drawn = false, dirty = true, destroyed = false;
    let mode = 'replay', [az, el] = VIEWS.replay, apart = 0;
    let focus = null, hover = null, drag = null;
    let scene = null;

    canvas.style.touchAction = 'pan-y pinch-zoom';
    canvas.style.cursor = 'grab';
    if (addTabStop) canvas.tabIndex = 0;
    const visible = () => seen && !document.hidden && canvas.clientWidth && canvas.clientHeight;
    function wake() {
      if (raf === null && renderer && !destroyed && visible()) raf = requestAnimationFrame(draw);
    }
    function suspend() {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = lastTime = null;
    }
    function invalidate(geometry = true) {
      if (geometry) scene = null;
      dirty = true;
      wake();
    }
    function frameState() {
      const sample = mode === 'replay' ? Math.min(time * track.hz, track.samples.length - 1) : 0;
      const index = Math.floor(sample);
      const a = track.samples[index], b = track.samples[Math.min(index + 1, track.samples.length - 1)];
      const joints = a.map((x, i) => x + (b[i] - x) * (sample - index));
      const gripper = joints[5];
      if (mode === 'reach') joints.fill(0, 0, 5);
      joints[5] = gripperAngle(gripper);
      const holding = mode === 'replay' && track.releases
        ? track.releases.filter(release => release <= time).length : null;
      return { time, duration, playing, joints, gripper, holding };
    }
    function currentScene(joints) {
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (!width || !height) return null;
      if (!scene || scene.width !== width || scene.height !== height) {
        const matrices = partMatrices(data.joints, parts, joints, apart);
        const worldCorners = parts.map((part, i) => part.corners.map(corner => point(matrices[i], corner)));
        const fit = mode === 'replay' && apart === 0 ? sweep : worldCorners.flat();
        const camera = cameraFor(fit, az, el, width, height);
        scene = { width, height, matrices, worldCorners, camera };
      }
      return scene;
    }
    function draw(now) {
      raf = null;
      if (!visible() || !renderer || gl.isContextLost()) { lastTime = null; return; }
      if (playing && lastTime !== null && now > lastTime) {
        time = Math.min(duration, time + (now - lastTime) / 1000);
        if (time === duration) playing = false;
        scene = null;
        dirty = true;
      }
      lastTime = playing ? now : null;
      if (dirty) {
        const frame = frameState();
        const { width, height, matrices, camera } = currentScene(frame.joints);
        // Always 2x: on ordinary screens the browser scales it down, which smooths the outlines.
        const dpr = Math.min(2, maxSize / width, maxSize / height);
        const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        renderer.resize(w, h);
        renderer.draw(camera, matrices, theme,
          part => Number(!focus || part.groups.includes(focus)),
          part => hover === part && (!focus || part.groups.includes(focus)) ? .28 : 0);
        drawn = true;
        dirty = false;
        opt.onFrame?.(frame);
      }
      if (playing) wake();
    }

    function pick(e) {
      if (!renderer || !drawn || !visible() || gl.isContextLost()) return null;
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
      return x >= 0 && y >= 0 && x < 1 && y < 1 ? renderer.pick(x, y) : null;
    }
    function setHover(part) {
      if (hover === part) return;
      hover = part;
      canvas.style.cursor = hover ? 'pointer' : 'grab';
      invalidate(false);
    }
    canvas.addEventListener('pointerdown', e => {
      if (drag || e.button !== 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, az, el, direction: null };
      canvas.setPointerCapture(e.pointerId);
    }, { signal });
    canvas.addEventListener('pointermove', e => {
      if (!drag) {
        if (e.pointerType === 'mouse') setHover(pick(e));
        return;
      }
      if (e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      const touch = e.pointerType === 'touch';
      if (!drag.direction && Math.hypot(dx, dy) > 5) {
        drag.direction = touch && Math.abs(dy) > Math.abs(dx) ? 'scroll' : 'turn';
        setHover(null);
      }
      if (drag.direction !== 'turn') return;
      az = drag.az - dx * .45;
      if (!touch) el = clamp(drag.el + dy * .3, 4, 78);
      canvas.style.cursor = 'grabbing';
      invalidate();
    }, { signal });
    function endDrag(e) {
      if (e.pointerId !== drag?.id) return;
      const tap = e.type === 'pointerup' && !drag.direction
        && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) <= 5;
      drag = null;
      const part = tap || e.pointerType === 'mouse' ? pick(e) : null;
      if (e.pointerType === 'mouse') setHover(part);
      canvas.style.cursor = hover ? 'pointer' : 'grab';
      if (tap) opt.onPick?.(part?.group ?? null);
    }
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(name, endDrag, { signal });
    }
    canvas.addEventListener('pointerleave', () => { if (!drag) setHover(null); }, { signal });
    canvas.addEventListener('keydown', e => {
      const turn = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[e.key];
      if (!turn) return;
      e.preventDefault();
      az += turn[0];
      el = clamp(el + turn[1], 4, 78);
      invalidate();
    }, { signal });

    const resize = new ResizeObserver(() => invalidate());
    resize.observe(canvas);
    const visibility = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      if (seen) invalidate(false);
      else suspend();
    });
    visibility.observe(canvas);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) suspend();
      else invalidate(false);
    }, { signal });
    window.addEventListener('resize', () => invalidate(), { signal });
    reduced.addEventListener('change', () => { if (reduced.matches) pause(); }, { signal });
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      suspend();
      renderer = null;
      drawn = false;
    }, { signal });
    canvas.addEventListener('webglcontextrestored', () => {
      renderer = createRenderer(gl, parts);
      invalidate(false);
    }, { signal });

    function setMode(name) {
      if (name !== mode) {
        mode = name;
        [az, el] = VIEWS[name];
      }
    }
    function pause() {
      if (!playing) return;
      playing = false;
      lastTime = null;
      invalidate(false);
    }
    return {
      play() {
        if (playing) return;
        setMode('replay');
        if (time === duration) time = 0;
        playing = true;
        lastTime = null;
        invalidate();
      },
      pause,
      seek(seconds) {
        if (!Number.isFinite(seconds)) return;
        setMode('replay');
        time = clamp(seconds, 0, duration);
        if (time === duration) playing = false;
        lastTime = null;
        invalidate();
      },
      explode(value) {
        if (!Number.isFinite(value)) return;
        const next = clamp(value);
        if (next === apart) return;
        apart = next;
        invalidate();
      },
      focus(group) {
        if (group === focus) return;
        focus = group;
        invalidate(false);
      },
      pose(name) {
        if (!Object.hasOwn(VIEWS, name)) return;
        setMode(name);
        [az, el] = VIEWS[name];
        if (name !== 'replay') pause();
        invalidate();
      },
      theme(t) { theme = { ...theme, ...t }; invalidate(false); },
      project(group) {
        const current = currentScene(frameState().joints);
        if (!current) return null;
        const points = current.worldCorners.filter((_, i) => parts[i].groups.includes(group)).flat();
        if (!points.length) return null;
        const { low, high } = bounds(points);
        const [x, y] = point(current.camera.matrix, low.map((n, i) => (n + high[i]) / 2));
        return [(x + 1) * current.width / 2, (1 - y) * current.height / 2];
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        suspend();
        events.abort();
        resize.disconnect();
        visibility.disconnect();
        renderer?.dispose();
        canvas.style.touchAction = original.touchAction;
        canvas.style.cursor = original.cursor;
        if (addTabStop) canvas.removeAttribute('tabindex');
      },
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { worldMatrices };
  else window.Arm3D = { mount };
})();
