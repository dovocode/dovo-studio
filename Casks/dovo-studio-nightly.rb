cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1222"
  sha256 "291582c276c89c0aa12d3b044957ca4192ba06db571c22812b9698bd967e70b8"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1222/Dovo-Studio-Nightly-0.0.9-nightly.1222-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
