import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { StatusDot } from '../../components/StatusDot';
import { APP_VERSION, SUPPORT_CONTACT } from '../../config/app';
import { SipagHost } from '../../native/SipagHost';
import { paymentEngine } from '../../state/paymentEngine';
import { useEngineState } from '../../state/useEngineState';
import { describeOrder, describeType, PHASE_LABELS, STATUS_LABELS } from '../../state/labels';
import { getConfig } from '../../storage/configStorage';
import { colors } from '../../theme/colors';
import { radius, spacing, typography } from '../../theme/spacing';
import { clearLog, dumpLogToConsole, getLogLines, getLogText } from '../../utils/appLog';
import { formatCentsToBRL } from '../../utils/currency';

interface Props {
  onOpenConfig: () => void;
}

function formatTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function StatusScreen({ onOpenConfig }: Props) {
  const engine = useEngineState();
  const [debugMode, setDebugMode] = useState(false);
  const [logTail, setLogTail] = useState<string[]>([]);
  const busy =
    engine.phase === 'charging' ||
    engine.phase === 'refunding' ||
    engine.phase === 'flushing_result' ||
    engine.phase === 'recovering';

  useEffect(() => {
    getConfig().then(c => setDebugMode(c.debugMode));
  }, []);

  useEffect(() => {
    if (!debugMode) return;
    getLogLines().then(lines => setLogTail(lines.slice(-30).reverse()));
  }, [debugMode, engine.lastUpdatedAt]);

  async function logHeader() {
    const c = await getConfig();
    return {
      app: `AutoMax Sipag ${APP_VERSION}`,
      terminalId: c.terminalId,
      api: c.apiBaseUrl,
      provider: engine.providerLabel,
      lib: engine.sdkVersion ?? '?',
      fase: engine.phase,
    };
  }

  async function handleReprint() {
    try {
      await paymentEngine.reprintLast();
    } catch (error) {
      Alert.alert('Reimprimir', String((error as Error)?.message ?? error));
    }
  }

  function handleStuck() {
    Alert.alert(
      'Resolver operação travada',
      'Use só se a tela da Sipag já fechou e o app continua "em andamento". O app vai consultar a última transação da maquineta e enviar o resultado ao caixa.',
      [
        { text: 'Voltar', style: 'cancel' },
        {
          text: 'Consultar maquineta',
          onPress: () => {
            if (!paymentEngine.interruptWait()) {
              Alert.alert('Resolver operação travada', 'Nenhuma espera em andamento.');
            }
          },
        },
      ],
    );
  }

  async function handleShareLog() {
    try {
      await Share.share({ title: 'Log AutoMax Sipag', message: await getLogText(await logHeader()) });
    } catch (error) {
      Alert.alert('Compartilhar log', String(error));
    }
  }

  async function handleDumpLog() {
    const n = await dumpLogToConsole(await logHeader());
    Alert.alert('Logcat', `${n} linhas enviadas (adb logcat -s ReactNativeJS).`);
  }

  function handleClearLog() {
    Alert.alert('Limpar log', 'Apagar todas as linhas do log?', [
      { text: 'Voltar', style: 'cancel' },
      { text: 'Limpar', style: 'destructive', onPress: () => clearLog().then(() => setLogTail([])) },
    ]);
  }

  const last = engine.lastOutcome;

  return (
    <View style={styles.container}>
      <View style={styles.topRow}>
        <Text style={styles.brand}>AutoMax · Sipag</Text>
        <Pressable onPress={onOpenConfig} hitSlop={12} style={styles.linkButton}>
          <Text style={styles.linkLabel}>Configuração</Text>
        </Pressable>
      </View>

      <View style={styles.center}>
        <View style={[styles.statusCard, busy && styles.statusCardBusy]}>
          <Text style={styles.statusText}>{PHASE_LABELS[engine.phase]}</Text>
          {engine.current ? <Text style={styles.orderText}>{describeOrder(engine.current)}</Text> : null}
          {engine.current?.externalRef ? <Text style={styles.caption}>Ref. {engine.current.externalRef}</Text> : null}
        </View>

        {engine.operatorHint ? <Text style={styles.hintText}>{engine.operatorHint}</Text> : null}
        {engine.cancelRequestedNotice ? (
          <Text style={styles.warningText}>Cancelamento solicitado pelo caixa — cancele na maquineta</Text>
        ) : null}
        {engine.lastError ? <Text style={styles.errorText}>{engine.lastError}</Text> : null}
        {engine.phase === 'terminal_not_ready' ? (
          <Pressable
            onPress={() => {
              SipagHost.openAllFilesAccessSettings().catch(() => false);
            }}
            style={styles.outlineButton}
            hitSlop={8}
          >
            <Text style={styles.outlineLabel}>Liberar acesso aos arquivos</Text>
          </Pressable>
        ) : null}

        {engine.current?.sdkStarted && engine.phase !== 'flushing_result' ? (
          <Pressable onPress={handleStuck} style={styles.outlineButton} hitSlop={8}>
            <Text style={styles.outlineLabel}>Resolver operação travada</Text>
          </Pressable>
        ) : null}

        {last && !busy ? (
          <View style={styles.lastBox}>
            <Text style={styles.caption}>Último pedido · {formatTime(last.finishedAt)}</Text>
            <Text style={styles.lastText}>
              {last.operation === 'cancellation' ? 'Estorno ' : ''}
              {formatCentsToBRL(last.amountCents)} ·{' '}
              {describeType(last.transactionType, last.installmentType, last.installmentCount)} ·{' '}
              {STATUS_LABELS[last.status] ?? last.status}
            </Text>
            {last.displayMessage ? <Text style={styles.caption}>{last.displayMessage}</Text> : null}
          </View>
        ) : null}

        <Pressable
          onPress={handleReprint}
          disabled={busy || !last}
          style={[styles.primaryButton, (busy || !last) && styles.disabledButton]}
          hitSlop={8}
        >
          <Text style={styles.primaryLabel}>Reimprimir último comprovante</Text>
        </Pressable>

        {debugMode ? (
          <View style={styles.debugBox}>
            <ScrollView style={styles.debugScroll}>
              {logTail.map((line, i) => (
                <Text key={i} selectable style={styles.debugText}>
                  {line}
                </Text>
              ))}
            </ScrollView>
            <View style={styles.debugActions}>
              <Pressable onPress={handleShareLog} style={styles.smallButton}>
                <Text style={styles.smallLabel}>Compartilhar log</Text>
              </Pressable>
              <Pressable onPress={handleDumpLog} style={styles.smallButton}>
                <Text style={styles.smallLabel}>Logcat</Text>
              </Pressable>
              <Pressable onPress={handleClearLog} style={styles.smallButtonOutline}>
                <Text style={styles.smallLabelOutline}>Limpar</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      <View style={styles.footer}>
        <View style={styles.row}>
          <StatusDot online={engine.online} />
          <Text style={styles.caption}>{engine.online ? 'Online' : 'Offline'}</Text>
          <Text style={styles.caption}> · Terminal {engine.terminalId || '— não configurado —'}</Text>
        </View>
        <Text style={styles.caption}>
          {engine.providerLabel || 'Provider não definido'}
          {engine.sdkVersion ? ` · lib ${engine.sdkVersion}` : ''} · app {APP_VERSION}
        </Text>
        <Text style={styles.caption}>
          Suporte: {SUPPORT_CONTACT.company} · {SUPPORT_CONTACT.phone}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.BACKGROUND, padding: spacing.lg, justifyContent: 'space-between' },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { color: colors.PRIMARY_DARK, ...typography.subtitle },
  linkButton: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  linkLabel: { color: colors.TEXT_SECONDARY, ...typography.body },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.md },
  statusCard: {
    backgroundColor: colors.SURFACE,
    borderRadius: radius.lg,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    borderWidth: 1,
    borderColor: colors.BORDER,
    width: '100%',
    alignItems: 'center',
    gap: spacing.sm,
  },
  statusCardBusy: { borderColor: colors.PRIMARY, borderWidth: 2 },
  statusText: { color: colors.TEXT_PRIMARY, textAlign: 'center', ...typography.title },
  orderText: { color: colors.PRIMARY_DARK, textAlign: 'center', ...typography.subtitle },
  hintText: { color: colors.INFO, textAlign: 'center', ...typography.subtitle },
  warningText: { color: colors.WARNING, textAlign: 'center', ...typography.subtitle },
  errorText: { color: colors.ERROR, textAlign: 'center', ...typography.caption },
  lastBox: {
    width: '100%',
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.SURFACE,
    gap: spacing.xs,
  },
  lastText: { color: colors.TEXT_PRIMARY, ...typography.body },
  primaryButton: {
    backgroundColor: colors.PRIMARY,
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    minHeight: 44,
    justifyContent: 'center',
  },
  disabledButton: { backgroundColor: colors.DISABLED },
  primaryLabel: { color: colors.TEXT_ON_PRIMARY, ...typography.subtitle },
  outlineButton: {
    borderWidth: 1,
    borderColor: colors.WARNING,
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  outlineLabel: { color: colors.WARNING, ...typography.body },
  debugBox: {
    width: '100%',
    backgroundColor: colors.SURFACE,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.BORDER,
    padding: spacing.sm,
  },
  debugScroll: { maxHeight: 140 },
  debugText: { color: colors.TEXT_PRIMARY, fontFamily: 'monospace', fontSize: 10 },
  debugActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm, flexWrap: 'wrap' },
  smallButton: {
    backgroundColor: colors.PRIMARY_DARK,
    borderRadius: radius.md,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  smallLabel: { color: colors.TEXT_ON_PRIMARY, ...typography.caption },
  smallButtonOutline: {
    borderWidth: 1,
    borderColor: colors.BORDER,
    borderRadius: radius.md,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  smallLabelOutline: { color: colors.TEXT_SECONDARY, ...typography.caption },
  footer: { borderTopWidth: 1, borderTopColor: colors.BORDER, paddingTop: spacing.md, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  caption: { color: colors.TEXT_SECONDARY, ...typography.caption },
});
