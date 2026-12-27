package `in`.sitepms.app

import android.app.Application
import `in`.sitepms.app.data.Api
import `in`.sitepms.app.data.Outbox
import `in`.sitepms.app.data.SecureStore

class PmsApp : Application() {
    val store by lazy { SecureStore(this) }
    val api by lazy { Api(store) }
    val outbox by lazy { Outbox(this, store) }
}
