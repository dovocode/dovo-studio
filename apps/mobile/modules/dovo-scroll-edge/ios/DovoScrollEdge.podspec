Pod::Spec.new do |s|
  s.name = 'DovoScrollEdge'
  s.version = '1.0.0'
  s.summary = 'Turns off the iOS 26 scroll edge effect of one list'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Dovo'
  s.homepage = 'https://github.com/dovocode/dovo-studio'
  s.platforms = { :ios => '16.0' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.swift_version = '5.9'
  s.source_files = '**/*.{h,m,mm,swift}'
end
