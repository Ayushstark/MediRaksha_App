import React, { useEffect, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

type Button = { text?: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void };
type Dialog = { title: string; message: string; buttons: Button[]; cancelable: boolean };

export function AppAlertProvider({ children }: { children: React.ReactNode }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);

  useEffect(() => {
    const nativeAlert = Alert.alert;
    (Alert as any).alert = (title: string, message?: string, buttons?: Button[], options?: { cancelable?: boolean }) => {
      setDialog({ title: title || 'MediRaksha', message: message || '', buttons: buttons?.length ? buttons : [{ text: 'OK' }], cancelable: options?.cancelable !== false });
    };
    return () => { (Alert as any).alert = nativeAlert; };
  }, []);

  const dismiss = (button?: Button) => {
    setDialog(null);
    if (button?.onPress) setTimeout(button.onPress, 120);
  };
  const destructive = dialog?.buttons.some((button) => button.style === 'destructive');

  return (
    <>
      {children}
      <Modal visible={!!dialog} transparent animationType="fade" onRequestClose={() => dialog?.cancelable && dismiss()}>
        <View style={styles.backdrop}>
          <View style={styles.card}>
            <View style={[styles.iconWrap, destructive && styles.dangerIcon]}>
              <Ionicons name={destructive ? 'alert-circle' : 'information-circle'} size={26} color={destructive ? '#DC2626' : '#1A237E'} />
            </View>
            <Text style={styles.title}>{dialog?.title}</Text>
            {dialog?.message ? <Text style={styles.message}>{dialog.message}</Text> : null}
            <View style={[styles.actions, (dialog?.buttons.length || 0) > 2 && styles.actionsStacked]}>
              {dialog?.buttons.map((button, index) => (
                <Pressable
                  key={`${button.text || 'action'}-${index}`}
                  onPress={() => dismiss(button)}
                  style={[
                    styles.button,
                    button.style === 'cancel' && styles.cancelButton,
                    button.style === 'destructive' && styles.destructiveButton,
                    (dialog.buttons.length || 0) > 2 && styles.stackedButton,
                  ]}
                >
                  <Text style={[styles.buttonText, button.style === 'cancel' && styles.cancelText, button.style === 'destructive' && styles.destructiveText]}>{button.text || 'OK'}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.52)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 420, backgroundColor: '#fff', borderRadius: 24, padding: 24, alignItems: 'center', shadowColor: '#0F172A', shadowOpacity: 0.2, shadowRadius: 24, elevation: 12 },
  iconWrap: { width: 54, height: 54, borderRadius: 18, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  dangerIcon: { backgroundColor: '#FEF2F2' },
  title: { color: '#172554', fontSize: 20, fontWeight: '800', textAlign: 'center' },
  message: { color: '#64748B', fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 9 },
  actions: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 10, width: '100%', marginTop: 22 },
  actionsStacked: { flexDirection: 'column-reverse' },
  button: { minWidth: 110, minHeight: 44, borderRadius: 14, backgroundColor: '#1A237E', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  stackedButton: { width: '100%' },
  cancelButton: { backgroundColor: '#F1F5F9' },
  destructiveButton: { backgroundColor: '#DC2626' },
  buttonText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  cancelText: { color: '#475569' },
  destructiveText: { color: '#fff' },
});
