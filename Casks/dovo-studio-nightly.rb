cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1310"
  sha256 "ec433908d6921cea7b3bb0714df79306db8875735b51511cbf49b1a06395a424"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1310/Dovo-Studio-Nightly-0.0.9-nightly.1310-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
