// 해시 라우터
//  - 주소: #/ , #/trip/:tripId , ...
//  - ← 뒤로 버튼은 "상위 화면"으로 이동 (브라우저 기록에 의존하지 않음)
//  - 작성 중인 화면을 떠날 때 확인
//
// 화면 모듈: export async function render(ctx) → { el, cleanup?, isDirty? }
//   ctx = { params, router, setParent(path), navType }
import { confirmDialog, showError } from './ui/common.js';

export class Router {
  /**
   * routes: [{ path: '/trip/:tripId', screen: module, parent: params => '/...' }]
   */
  constructor(root, routes) {
    this.root = root;
    this.routes = routes.map(r => ({ ...r, ...compile(r.path) }));
    this.stack = [];          // 앱 안에서 이동한 경로 기록 (뒤로가기 판단용)
    this.current = null;      // { path, route, params, view, parent }
    this.scroll = new Map();  // 경로별 스크롤 위치
    this.replacing = false;
    this.skipGuard = false;
    this.renderToken = 0;
    this.onHash = () => this.handle();
  }

  start() {
    window.addEventListener('hashchange', this.onHash);
    this.root.addEventListener('click', e => {
      if (e.target.closest('[data-act="back"]')) {
        e.preventDefault();
        this.back();
      }
    });
    return this.handle();
  }

  stop() {
    window.removeEventListener('hashchange', this.onHash);
  }

  get path() {
    const h = decodeURI(location.hash.replace(/^#/, ''));
    return h && h.startsWith('/') ? h : '/';
  }

  /** 앞으로 이동 (기록 추가) */
  go(path) {
    if (path === this.path) return this.handle(true);
    location.hash = path;
  }

  /** 현재 기록을 바꾸며 이동 */
  replace(path, { force = false } = {}) {
    this.replacing = true;
    this.skipGuard = force;
    location.replace('#' + path);
  }

  /**
   * 지정한 화면으로 돌아가기. 직전 화면이면 브라우저 뒤로가기, 아니면 기록 교체.
   * force: 작성 중 확인을 건너뜀 (저장 직후 등)
   */
  leaveTo(path, { force = false } = {}) {
    this.skipGuard = force;
    if (this.stack.length >= 2 && this.stack[this.stack.length - 2] === path) {
      history.back();
    } else {
      this.replace(path, { force });
    }
  }

  /** ← 뒤로: 상위 화면으로 */
  back() {
    const parent = this.current?.parent;
    if (parent != null) this.leaveTo(parent);
  }

  /** 현재 화면 다시 그리기 */
  refresh() {
    return this.handle(true);
  }

  async handle(force = false) {
    const path = this.path;
    if (!force && this.current && this.current.path === path) return;

    // 작성 중 확인
    if (!force && !this.skipGuard && this.current?.view?.isDirty?.()) {
      const ok = await confirmDialog({
        title: '작성 중인 내용이 있습니다',
        message: '저장하지 않고 나갈까요?',
        ok: '나가기',
        cancel: '계속 작성',
        danger: true,
      });
      if (!ok) {
        // 주소를 원래대로 되돌림 (pushState 는 hashchange 를 일으키지 않음)
        this.replacing = false;
        history.pushState(null, '', '#' + this.current.path);
        return;
      }
    }
    this.skipGuard = false;

    // 기록 동기화
    let navType = 'push';
    if (force) navType = 'refresh';
    else if (this.replacing) {
      navType = 'replace';
      if (this.stack.length) this.stack[this.stack.length - 1] = path;
      else this.stack.push(path);
    } else if (this.stack.length >= 2 && this.stack[this.stack.length - 2] === path) {
      navType = 'pop';
      this.stack.pop();
    } else if (this.stack[this.stack.length - 1] !== path) {
      this.stack.push(path);
    }
    this.replacing = false;

    // 스크롤 위치 저장
    if (this.current) this.scroll.set(this.current.path, window.scrollY);

    const match = this.match(path);
    if (!match) {
      this.replace('/', { force: true });
      return;
    }
    const { route, params } = match;
    const token = ++this.renderToken;
    const state = {
      path, route, params, view: null,
      parent: route.parent ? route.parent(params) : null,
    };
    const ctx = {
      params,
      router: this,
      navType,
      setParent: p => { state.parent = p; },
    };

    let view;
    try {
      view = await route.screen.render(ctx);
    } catch (e) {
      if (token !== this.renderToken) return;
      showError(e);
      if (path !== '/') this.replace('/', { force: true });
      return;
    }
    if (token !== this.renderToken) { view?.cleanup?.(); return; }
    if (!view) return; // 화면이 스스로 다른 곳으로 이동함

    this.current?.view?.cleanup?.();
    state.view = view;
    this.current = state;
    this.root.replaceChildren(view.el);
    const y = navType === 'pop' || navType === 'refresh' ? (this.scroll.get(path) || 0) : 0;
    window.scrollTo(0, y);
    view.mounted?.();
  }

  match(path) {
    for (const route of this.routes) {
      const m = route.re.exec(path);
      if (m) {
        const params = {};
        route.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
        return { route, params };
      }
    }
    return null;
  }
}

function compile(path) {
  const keys = [];
  const re = new RegExp('^' + path.replace(/:([a-zA-Z]+)/g, (_, k) => {
    keys.push(k);
    return '([^/]+)';
  }) + '$');
  return { re, keys };
}
