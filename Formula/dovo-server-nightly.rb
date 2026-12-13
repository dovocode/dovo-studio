class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1290"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1290/Dovo-Server-Nightly-0.0.9-nightly.1290-macos-arm64.tar.gz"
      sha256 "7a5f20874971978c90a279ce30220b264f48522675217bb950575bd4b737f09f"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1290/Dovo-Server-Nightly-0.0.9-nightly.1290-linux-arm64.tar.gz"
      sha256 "19a598ed85a6237223a3458d2a952b47c8fb8fc90129adfffde56e47dccc367a"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1290/Dovo-Server-Nightly-0.0.9-nightly.1290-linux-x64.tar.gz"
      sha256 "37b14985c80f6f04f39e241bf405ab469c22a41b698e3f39b3c17203a7935d70"
    end
  end
  def install
    libexec.install Dir["*"]
    bin.install_symlink libexec/"bin/dovo-server-nightly"
  end
  def caveats
    <<~EOS
      Configure: dovo-server-nightly setup
      Start:     dovo-server-nightly start
      Pair:      dovo-server-nightly pair
      Finish active work and stop before upgrading, then start again.
      Data is stored in ~/.dovo by default and is never removed by uninstall.
      This formula does not register an automatic login service.
    EOS
  end
  test do
    assert_match "Usage:", shell_output("#{bin}/dovo-server-nightly --help")
  end
end
