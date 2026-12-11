cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1253"
  sha256 "0d7336042a8af6d408d3d2f8d96f7a0d022e153419e69c3aafa99768cdba344f"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1253/Dovo-Studio-Nightly-0.0.9-nightly.1253-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
