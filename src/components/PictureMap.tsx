/**
 * The festival map picture on its own: drag to move, pinch to zoom, tap or long-press a place, and
 * things pinned to it that stay the same size as you zoom. Uses React Native's own touch handling
 * (the responder props on a View), so it needs no extra native code and works in Expo Go.
 */
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Image, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { clampView, pinch, toPicture, viewFor, type Point, type View as Placement } from '../lib/festmap';

export type Pin = {
  key: string;
  /** Where it goes, in picture pixels. */
  x: number;
  y: number;
  /** The box the pin is drawn in, and which part of its height sits on the spot (0 top, 0.5 middle, 1 bottom). */
  width: number;
  height: number;
  anchorY?: number;
  node: ReactNode;
};

export type PictureMapHandle = {
  /** Brings these picture points into view; one point zooms in around it; none shows the whole picture. */
  show: (points: Point[]) => void;
};

type Props = {
  uri: string;
  width: number;
  height: number;
  pins?: Pin[];
  /** Points to frame when it first appears (the whole picture if empty). */
  initial?: Point[];
  onTap?: (p: Point) => void;
  onLongPress?: (p: Point) => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  ref?: Ref<PictureMapHandle>;
};

const MOVE = 8; // points a finger can wander and still count as a tap
const LONG_MS = 500;
const TAP_MS = 400;

/** From a bit smaller than the whole picture up to about 3 screen points per picture pixel. */
function zoomRange(vw: number, vh: number, w: number, h: number) {
  const whole = Math.min(vw / w, vh / h);
  return { min: whole * 0.9, max: Math.max(whole * 10, 3) };
}

const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

type Live = {
  view: Placement | null;
  size: { w: number; h: number } | null;
  pending: Point[] | null;
  initial?: Point[];
  onTap?: (p: Point) => void;
  onLongPress?: (p: Point) => void;
};

/** A touch in progress: a drag or a pinch, and whether it's still a tap. */
type Gesture = {
  mode: 'none' | 'pan' | 'pinch';
  v0: Placement | null;
  origin: Point;
  start: Point;
  m0: Point;
  d0: number;
  moved: boolean;
  multi: boolean;
  longDone: boolean;
  t0: number;
  timer: ReturnType<typeof setTimeout> | undefined;
};

export function PictureMap({ uri, width: w, height: h, pins = [], initial, onTap, onLongPress, style, accessibilityLabel, ref }: Props) {
  const [view, setView] = useState<Placement | null>(null);
  // Touch handlers run outside rendering, so they read the latest values from here.
  const live = useRef<Live>({ view: null, size: null, pending: null, initial, onTap, onLongPress });
  useLayoutEffect(() => {
    live.current.onTap = onTap;
    live.current.onLongPress = onLongPress;
    live.current.initial = initial;
  });

  const place = useCallback((v: Placement) => {
    live.current.view = v;
    setView(v);
  }, []);

  const show = useCallback(
    (points: Point[]) => {
      const sz = live.current.size;
      if (!sz) {
        live.current.pending = points; // shown once it has a size
        return;
      }
      let box = { x: 0, y: 0, w, h };
      let pad = 8;
      if (points.length) {
        const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
        let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        // Never closer than about an eighth of the picture, so one person shows with what's around them.
        const least = Math.max(w, h) / 8;
        if (x1 - x0 < least) [x0, x1] = [(x0 + x1) / 2 - least / 2, (x0 + x1) / 2 + least / 2];
        if (y1 - y0 < least) [y0, y1] = [(y0 + y1) / 2 - least / 2, (y0 + y1) / 2 + least / 2];
        box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        pad = 50;
      }
      const { min, max } = zoomRange(sz.w, sz.h, w, h);
      place(clampView(viewFor(box, sz.w, sz.h, pad), sz.w, sz.h, w, h, min, max));
    },
    [w, h, place],
  );

  useImperativeHandle(ref, () => ({ show }), [show]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width: vw, height: vh } = e.nativeEvent.layout;
    if (!vw || !vh) return;
    const first = !live.current.size;
    live.current.size = { w: vw, h: vh };
    const pending = live.current.pending;
    live.current.pending = null;
    if (pending) show(pending);
    else if (first || !live.current.view) show(live.current.initial ?? []);
    else {
      const { min, max } = zoomRange(vw, vh, w, h);
      place(clampView(live.current.view, vw, vh, w, h, min, max));
    }
  };

  // Touches. Children don't take touches, so the first touch's location tells us where this view is on screen.
  const gest = useRef<Gesture>({
    mode: 'none', v0: null, origin: { x: 0, y: 0 }, start: { x: 0, y: 0 }, m0: { x: 0, y: 0 }, d0: 1,
    moved: false, multi: false, longDone: false, t0: 0, timer: undefined,
  });
  const fingers = (e: GestureResponderEvent): Point[] =>
    e.nativeEvent.touches.map((t) => ({ x: t.pageX - gest.current.origin.x, y: t.pageY - gest.current.origin.y }));
  // Starts (or restarts, when a finger is added or lifted) a drag or pinch from where things are now.
  const begin = (list: Point[]) => {
    const g = gest.current;
    g.v0 = live.current.view;
    if (list.length >= 2) {
      g.mode = 'pinch';
      g.m0 = mid(list[0], list[1]);
      g.d0 = gap(list[0], list[1]) || 1;
    } else {
      g.mode = 'pan';
      g.start = list[0];
    }
  };
  const onGrant = (e: GestureResponderEvent) => {
    const g = gest.current, t = e.nativeEvent;
    g.origin = { x: t.pageX - t.locationX, y: t.pageY - t.locationY };
    g.moved = false;
    g.multi = false;
    g.longDone = false;
    g.t0 = Date.now();
    const list = fingers(e);
    begin(list.length ? list : [{ x: t.locationX, y: t.locationY }]);
    const at = g.start;
    clearTimeout(g.timer);
    g.timer = setTimeout(() => {
      const v = live.current.view, cb = live.current.onLongPress;
      if (g.moved || g.multi || !v || !cb) return;
      g.longDone = true;
      cb(toPicture(v, at));
    }, LONG_MS);
    return true; // keeps Android's own scrolling views from taking the touch, as PanResponder does
  };
  const onMove = (e: GestureResponderEvent) => {
    const g = gest.current, list = fingers(e), sz = live.current.size;
    if (!list.length || !sz) return;
    if (list.length >= 2) g.multi = true;
    if ((list.length >= 2 ? 'pinch' : 'pan') !== g.mode) begin(list);
    const v0 = g.v0;
    if (!v0) return;
    let v: Placement;
    if (g.mode === 'pinch') {
      g.moved = true;
      v = pinch(v0, g.m0, g.d0, mid(list[0], list[1]), gap(list[0], list[1]));
    } else {
      const dx = list[0].x - g.start.x, dy = list[0].y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) < MOVE) return;
      g.moved = true;
      v = { s: v0.s, tx: v0.tx + dx, ty: v0.ty + dy };
    }
    const { min, max } = zoomRange(sz.w, sz.h, w, h);
    place(clampView(v, sz.w, sz.h, w, h, min, max));
  };
  const onRelease = () => {
    const g = gest.current;
    clearTimeout(g.timer);
    const v = live.current.view, cb = live.current.onTap;
    if (!g.moved && !g.multi && !g.longDone && Date.now() - g.t0 < TAP_MS && v && cb) cb(toPicture(v, g.start));
    g.mode = 'none';
  };
  const onEnd = () => {
    clearTimeout(gest.current.timer);
    gest.current.mode = 'none';
  };
  useEffect(() => {
    const g = gest.current;
    return () => clearTimeout(g.timer); // no long-press after the screen has closed
  }, []);

  return (
    <View
      style={[{ overflow: 'hidden', backgroundColor: '#0d0907' }, style]}
      onLayout={onLayout}
      accessibilityLabel={accessibilityLabel}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={onGrant}
      onResponderMove={onMove}
      onResponderRelease={onRelease}
      onResponderTerminate={onEnd}
    >
      {view && (
        <>
          {/* Drawn at full size and scaled, so zooming in stays sharp. React Native scales about the
              centre, so the move allows for that. */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: w,
              height: h,
              transform: [{ translateX: view.tx - (w / 2) * (1 - view.s) }, { translateY: view.ty - (h / 2) * (1 - view.s) }, { scale: view.s }],
            }}
          >
            <Image source={{ uri }} style={{ width: w, height: h }} resizeMode="stretch" accessibilityIgnoresInvertColors />
          </View>
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {pins.map((p) => (
              <View
                key={p.key}
                style={{
                  position: 'absolute',
                  left: p.x * view.s + view.tx - p.width / 2,
                  top: p.y * view.s + view.ty - p.height * (p.anchorY ?? 0.5),
                  width: p.width,
                  height: p.height,
                  alignItems: 'center',
                }}
              >
                {p.node}
              </View>
            ))}
          </View>
        </>
      )}
    </View>
  );
}
