import ExpoModulesCore
import WatchConnectivity

/// For `apps/mobile/src/gate/watchComputers.ts`, which makes and renews the Watch's keys.
// Unchecked: `sendEvent` is safe from any thread, and `observer` is touched only by create and destroy.
public final class WatchLinkModule: Module, @unchecked Sendable {
  private var observer: (any NSObjectProtocol)?

  public func definition() -> ModuleDefinition {
    Name("MeshRouterWatch")
    Events("onWatchChange")

    OnCreate { [weak self] in
      self?.observer = NotificationCenter.default.addObserver(
        forName: WatchLinkSubscriber.watchChanged, object: nil, queue: nil
      ) { [weak self] _ in self?.sendEvent("onWatchChange", [:]) }
    }
    OnDestroy {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
      self.observer = nil
    }

    /// Whether a Watch with the app is paired.
    Function("watchReady") { () -> Bool in WatchLinkSubscriber.isWatchReady }
    Function("computers") { () throws -> String? in
      switch WatchComputerStore.read() {
      case .list(let data): return String(decoding: data, as: UTF8.self)
      case .none: return nil
      case .unreadable: throw WatchComputerStore.Failure()
      }
    }
    Function("setComputers") { (json: String) throws in
      try WatchComputerStore.save(Data(json.utf8))
      WatchLinkSubscriber.sendComputerIds()
    }
  }
}
