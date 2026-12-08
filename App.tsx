import React, { useEffect, useState } from 'react';
import { AppState, StatusBar, StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { SipagHost } from './src/native/SipagHost';
import { ConfigScreen } from './src/screens/Config';
import { StatusScreen } from './src/screens/Status';
import { paymentEngine } from './src/state/paymentEngine';
import { colors } from './src/theme/colors';
import { getConfig } from './src/storage/configStorage';
import { appLog, setLogcatMirror } from './src/utils/appLog';

type Screen = 'status' | 'config';

export default function App() {
  const [screen, setScreen] = useState<Screen>('status');

  useEffect(() => {
    // Serviço em primeiro plano: mantém o processo vivo com a tela apagada / app Sipag na frente.
    SipagHost.startKeepAlive('AutoMax Sipag', 'Aguardando venda no caixa').catch(error =>
      appLog('ERROR', `startKeepAlive falhou: ${String(error)}`),
    );
    getConfig()
      .then(config => setLogcatMirror(config.debugMode))
      .catch(() => undefined);
    paymentEngine.start();
    const sub = AppState.addEventListener('change', state => {
      appLog('APPSTATE', state);
      if (state === 'active') paymentEngine.wake();
    });
    return () => sub.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea}>
        <StatusBar barStyle="dark-content" backgroundColor={colors.BACKGROUND} />
        {screen === 'status' ? (
          <StatusScreen onOpenConfig={() => setScreen('config')} />
        ) : (
          <ConfigScreen onClose={() => setScreen('status')} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.BACKGROUND },
});
