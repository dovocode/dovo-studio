Pod::Spec.new do |s|
  s.name = 'DovoTinyAsr'
  s.version = '1.0.0'
  s.summary = 'Bundled Telegram TinyASR offline streaming speech recognition for Dovo'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Dovo'
  s.homepage = 'https://github.com/dovocode/dovo-studio'
  s.platforms = { :ios => '16.0' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.swift_version = '5.9'
  s.source_files = 'DovoTinyAsrBridge.h', 'DovoTinyAsrGunzip.c', 'DovoTinyAsrModule.swift'
  s.public_header_files = 'DovoTinyAsrBridge.h'
  s.libraries = 'z'

  prebuilt_lib = File.join(__dir__, 'Prebuilt', 'libdovo_tinyasr_mobile.a')
  prebuilt_models = File.join(__dir__, 'Prebuilt', 'models')

  if File.exist?(prebuilt_lib)
    s.vendored_libraries = 'Prebuilt/libdovo_tinyasr_mobile.a'
    s.pod_target_xcconfig = {
      'SWIFT_ACTIVE_COMPILATION_CONDITIONS' => '$(inherited) DOVO_TINYASR_ENABLED'
    }
    if Dir.exist?(prebuilt_models) && !Dir.glob(File.join(prebuilt_models, '*')).empty?
      s.resource_bundles = {
        'DovoTinyAsrModels' => ['Prebuilt/models/*']
      }
    end
  end
end
