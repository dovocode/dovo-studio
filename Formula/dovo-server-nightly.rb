class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1184"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1184/Dovo-Server-Nightly-0.0.9-nightly.1184-macos-arm64.tar.gz"
      sha256 "120e15e4ec5ab74f5800b8daaea08af5bf5f74d99ee90f296f9543c20d7c9ae5"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1184/Dovo-Server-Nightly-0.0.9-nightly.1184-linux-arm64.tar.gz"
      sha256 "fd649d2ef261a01db51e2983de29f5d319dbae45093b1eae66d75ac43fe0dec2"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1184/Dovo-Server-Nightly-0.0.9-nightly.1184-linux-x64.tar.gz"
      sha256 "8798618b57dfc125ab9882da4a9da160c90bc87e29c089e88aac33c8dcb8449b"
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
