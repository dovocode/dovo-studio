cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1373"
  sha256 "6a216d7e3361f1f13a717f3186a253eff280e91600954aaa5c5536ebc1659973"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1373/Dovo-Studio-Nightly-0.0.9-nightly.1373-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
