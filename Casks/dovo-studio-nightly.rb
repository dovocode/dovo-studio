cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1149"
  sha256 "0ff4d12ebc5cacaa08b52d8b7bc60e78157fc78e7bfe086f075c42c995609536"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1149/Dovo-Studio-Nightly-0.0.9-nightly.1149-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
