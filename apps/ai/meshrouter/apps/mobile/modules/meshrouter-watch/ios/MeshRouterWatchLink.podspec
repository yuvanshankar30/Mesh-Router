Pod::Spec.new do |s|
  s.name = "MeshRouterWatchLink"
  s.version = "1.0.0"
  s.summary = "Signs the Apple Watch app in through the iPhone app and gives it its computers."
  s.description = s.summary
  s.author = "MeshRouter"
  s.homepage = "https://meshrouter.example.com"
  s.license = { :type => "MIT" }
  s.platforms = { :ios => "18.0" }
  s.source = { :git => "" }
  s.static_framework = true
  s.dependency "ExpoModulesCore"
  s.dependency "MeshRouterDictation"
  s.source_files = "**/*.swift"
end
