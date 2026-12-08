/**
 * @format
 */

import {AppRegistry} from 'react-native';
import App from './App';
import {name as appName} from './app.json';

AppRegistry.registerComponent(appName, () => App);

// Tarefa headless permanente, iniciada pelo KeepAliveService: enquanto ela existe o React Native
// não pausa os temporizadores do JS com a tela apagada ou outro app na frente (o laço da fila depende deles).
AppRegistry.registerHeadlessTask('AutoMaxSipagKeepAlive', () => () => new Promise(() => {}));
