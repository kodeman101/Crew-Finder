import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { C, pinColor, STATUSES, type Status } from '../lib/theme';

type BtnKind = 'hot' | 'ink' | 'ghost' | 'danger';

export function Button({
  title,
  onPress,
  kind = 'hot',
  disabled,
  busy,
  style,
  small,
}: {
  title: string;
  onPress: () => void;
  kind?: BtnKind;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}) {
  const bg = { hot: C.hot, ink: C.ink, ghost: 'transparent', danger: 'transparent' }[kind];
  const fg = { hot: '#fff', ink: C.bg, ghost: C.ink, danger: C.red }[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || !!busy }}
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        s.btn,
        small && s.btnSmall,
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
        (kind === 'ghost' || kind === 'danger') && { borderWidth: 1, borderColor: kind === 'danger' ? C.red : C.line },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={[s.btnText, small && { fontSize: 15 }, { color: fg }]}>{title}</Text>}
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function H2({ children }: { children: ReactNode }) {
  return <Text style={s.h2}>{children}</Text>;
}

export function Muted({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <Text style={[s.muted, style as object]}>{children}</Text>;
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={{ marginTop: 12 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput placeholderTextColor="#7d6a5c" style={s.input} accessibilityLabel={label} {...props} />
    </View>
  );
}

export function Avatar({ name, color, size = 36, ring }: { name: string; color: number; size?: number; ring?: string }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: pinColor(color),
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: ring ? 3 : 2,
        borderColor: ring ?? '#fff',
      }}
    >
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.42 }}>{(name.trim()[0] ?? '?').toUpperCase()}</Text>
    </View>
  );
}

export function StatusTag({ status }: { status: Status }) {
  const st = STATUSES[status] ?? STATUSES.ok;
  return (
    <View style={[s.tag, { backgroundColor: st.color }]}>
      <Text style={s.tagText}>{st.label}</Text>
    </View>
  );
}

export function Chip({ label, on, onPress, color }: { label: string; on: boolean; onPress: () => void; color?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[s.chip, on && { backgroundColor: color ?? C.ink }]}
    >
      <Text style={[s.chipText, on && { color: color ? '#fff' : C.bg }]}>{label}</Text>
    </Pressable>
  );
}

export const s = StyleSheet.create({
  btn: { minHeight: 48, borderRadius: 12, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center' },
  btnSmall: { minHeight: 40, paddingHorizontal: 12, borderRadius: 10 },
  btnText: { fontSize: 17, fontWeight: '700' },
  card: { backgroundColor: C.card, borderRadius: 18, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: C.line },
  h2: { color: C.ink, fontSize: 20, fontWeight: '800', marginBottom: 6 },
  muted: { color: C.mute, fontSize: 15, lineHeight: 21 },
  label: { color: C.mute, fontSize: 14, fontWeight: '600', marginBottom: 6 },
  input: {
    backgroundColor: C.bg,
    color: C.ink,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 14,
    minHeight: 48,
    fontSize: 17,
  },
  tag: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, alignSelf: 'flex-start' },
  tagText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  chip: { borderRadius: 999, paddingHorizontal: 14, minHeight: 40, justifyContent: 'center', backgroundColor: C.card2, marginRight: 8, marginBottom: 8 },
  chipText: { color: C.ink, fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
