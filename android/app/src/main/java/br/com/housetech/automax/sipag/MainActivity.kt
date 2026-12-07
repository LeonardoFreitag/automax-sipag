package br.com.housetech.automax.sipag

import br.com.housetech.automax.sipag.bridge.SipagApiX990Module
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "AutoMaxSipagPOS"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  // A lib Sipag (X990) pede permissões de armazenamento e retoma a transação
  // pendente por estes dois ganchos da Activity hospedeira.
  override fun onResume() {
    super.onResume()
    SipagApiX990Module.onHostResume(this)
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    SipagApiX990Module.onHostPermissionsResult(this, requestCode, grantResults)
  }
}
