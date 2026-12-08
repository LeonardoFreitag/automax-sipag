import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { testConnection } from '../../api/authApi';
import { SipagHost } from '../../native/SipagHost';
import { paymentEngine } from '../../state/paymentEngine';
import { clearAuthSession } from '../../storage/authStorage';
import { AppConfig, getConfig, normalizeBaseUrl, ProviderChoice, saveConfig } from '../../storage/configStorage';
import { colors } from '../../theme/colors';
import { radius, spacing, typography } from '../../theme/spacing';
import { appLog, setLogcatMirror } from '../../utils/appLog';

interface Props {
  onClose: () => void;
}

const PROVIDERS: { id: ProviderChoice; label: string }[] = [
  { id: 'auto', label: 'Automático' },
  { id: 'pos7', label: 'P2 (POS7)' },
  { id: 'apix990', label: 'X990/DX8000/A960' },
  { id: 'simulado', label: 'Simulado' },
];

export function ConfigScreen({ onClose }: Props) {
  const [unlocked, setUnlocked] = useState(false);
  const [pin, setPin] = useState('');
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [pollSeconds, setPollSeconds] = useState('2');
  const [newPin, setNewPin] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [sdkInfo, setSdkInfo] = useState<string | null>(null);

  useEffect(() => {
    getConfig().then(c => {
      setConfig(c);
      setPollSeconds(String(c.pollIntervalMs / 1000));
    });
  }, []);

  if (!config) return null;

  const set = <K extends keyof AppConfig>(key: K, value: AppConfig[K]) => setConfig({ ...config, [key]: value });

  if (!unlocked) {
    return (
      <View style={styles.lockContainer}>
        <Text style={styles.title}>Configuração</Text>
        <Text style={styles.caption}>PIN do técnico</Text>
        <TextInput
          style={styles.input}
          value={pin}
          onChangeText={setPin}
          keyboardType="number-pad"
          secureTextEntry
          autoFocus
          onSubmitEditing={() => (pin === config.adminPin ? setUnlocked(true) : Alert.alert('PIN incorreto'))}
        />
        <View style={styles.row}>
          <Pressable style={styles.secondaryButton} onPress={onClose}>
            <Text style={styles.secondaryLabel}>Voltar</Text>
          </Pressable>
          <Pressable
            style={styles.primaryButton}
            onPress={() => (pin === config.adminPin ? setUnlocked(true) : Alert.alert('PIN incorreto'))}
          >
            <Text style={styles.primaryLabel}>Entrar</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    const r = await testConnection({ ...config!, apiBaseUrl: normalizeBaseUrl(config!.apiBaseUrl) });
    setTesting(false);
    setTestResult(r.ok ? `Conexão OK${r.customerId ? ` (customer ${r.customerId})` : ''}` : `Falhou: ${r.error}`);
  }

  async function handleSave() {
    if (!config!.terminalId.trim()) {
      Alert.alert('Configuração', 'Informe o Terminal ID (o mesmo configurado no PDV).');
      return;
    }
    const seconds = parseFloat(pollSeconds.replace(',', '.'));
    const next: AppConfig = {
      ...config!,
      pollIntervalMs: Number.isFinite(seconds) ? seconds * 1000 : 2000,
      adminPin: newPin.trim() ? newPin.trim() : config!.adminPin,
    };
    await saveConfig(next);
    await clearAuthSession();
    setLogcatMirror(next.debugMode);
    appLog('CONFIG', 'configuração salva', { ...next });
    paymentEngine.invalidateProvider();
    paymentEngine.wake();
    onClose();
  }

  async function handleDiagnose() {
    try {
      const text = await SipagHost.describeSdk();
      setSdkInfo(text);
      appLog('CONFIG', 'diagnóstico SDK', { text });
    } catch (error) {
      setSdkInfo(`Falhou: ${String(error)}`);
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Configuração</Text>

      <Text style={styles.label}>URL da API</Text>
      <TextInput
        style={styles.input}
        value={config.apiBaseUrl}
        onChangeText={v => set('apiBaseUrl', v)}
        autoCapitalize="none"
        keyboardType="url"
      />

      <Text style={styles.label}>E-mail do usuário de integração</Text>
      <TextInput
        style={styles.input}
        value={config.userEmail}
        onChangeText={v => set('userEmail', v)}
        autoCapitalize="none"
        keyboardType="email-address"
      />

      <Text style={styles.label}>Senha</Text>
      <TextInput
        style={styles.input}
        value={config.userPassword}
        onChangeText={v => set('userPassword', v)}
        secureTextEntry
      />

      <Text style={styles.label}>Terminal ID (igual ao do PDV)</Text>
      <TextInput
        style={styles.input}
        value={config.terminalId}
        onChangeText={v => set('terminalId', v)}
        autoCapitalize="characters"
        placeholder="CAIXA01"
      />

      <Text style={styles.label}>Intervalo de consulta (segundos)</Text>
      <TextInput style={styles.input} value={pollSeconds} onChangeText={setPollSeconds} keyboardType="decimal-pad" />

      <Text style={styles.label}>Biblioteca Sipag</Text>
      <View style={styles.chips}>
        {PROVIDERS.map(p => (
          <Pressable
            key={p.id}
            onPress={() => set('provider', p.id)}
            style={[styles.chip, config.provider === p.id && styles.chipActive]}
          >
            <Text style={[styles.chipLabel, config.provider === p.id && styles.chipLabelActive]}>{p.label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.switchRow}>
        <Text style={styles.label}>Modo debug (log na tela)</Text>
        <Switch value={config.debugMode} onValueChange={v => set('debugMode', v)} />
      </View>

      <Text style={styles.label}>Novo PIN do técnico (vazio = manter)</Text>
      <TextInput
        style={styles.input}
        value={newPin}
        onChangeText={setNewPin}
        keyboardType="number-pad"
        secureTextEntry
      />

      <Pressable style={styles.secondaryButton} onPress={handleTest} disabled={testing}>
        <Text style={styles.secondaryLabel}>{testing ? 'Testando…' : 'Testar conexão'}</Text>
      </Pressable>
      {testResult ? <Text style={styles.caption}>{testResult}</Text> : null}

      <Pressable style={styles.secondaryButton} onPress={handleDiagnose}>
        <Text style={styles.secondaryLabel}>Diagnóstico SDK</Text>
      </Pressable>
      {sdkInfo ? (
        <Text selectable style={styles.mono}>
          {sdkInfo}
        </Text>
      ) : null}

      <View style={styles.row}>
        <Pressable style={styles.secondaryButton} onPress={onClose}>
          <Text style={styles.secondaryLabel}>Cancelar</Text>
        </Pressable>
        <Pressable style={styles.primaryButton} onPress={handleSave}>
          <Text style={styles.primaryLabel}>Salvar</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  lockContainer: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.BACKGROUND,
  },
  container: { flex: 1, backgroundColor: colors.BACKGROUND },
  content: { padding: spacing.lg, gap: spacing.sm },
  title: { color: colors.TEXT_PRIMARY, marginBottom: spacing.sm, ...typography.title },
  label: { color: colors.TEXT_SECONDARY, marginTop: spacing.sm, ...typography.body },
  caption: { color: colors.TEXT_SECONDARY, ...typography.caption },
  mono: { color: colors.TEXT_PRIMARY, fontFamily: 'monospace', fontSize: 10 },
  input: {
    backgroundColor: colors.SURFACE,
    borderWidth: 1,
    borderColor: colors.BORDER,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.TEXT_PRIMARY,
    ...typography.body,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    borderWidth: 1,
    borderColor: colors.BORDER,
    borderRadius: radius.lg,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  chipActive: { backgroundColor: colors.PRIMARY, borderColor: colors.PRIMARY },
  chipLabel: { color: colors.TEXT_SECONDARY, ...typography.body },
  chipLabelActive: { color: colors.TEXT_ON_PRIMARY },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  row: { flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end', marginTop: spacing.md },
  primaryButton: {
    backgroundColor: colors.PRIMARY,
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  primaryLabel: { color: colors.TEXT_ON_PRIMARY, ...typography.subtitle },
  secondaryButton: {
    borderWidth: 1,
    borderColor: colors.PRIMARY,
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  secondaryLabel: { color: colors.PRIMARY_DARK, ...typography.body },
});
