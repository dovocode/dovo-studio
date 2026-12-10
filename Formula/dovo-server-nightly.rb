class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1234"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1234/Dovo-Server-Nightly-0.0.9-nightly.1234-macos-arm64.tar.gz"
      sha256 "22c4119b90e9dcde8488d6950796e81fa6c4d98917cf9f90502f0c625c192670"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1234/Dovo-Server-Nightly-0.0.9-nightly.1234-linux-arm64.tar.gz"
      sha256 "6df7f355153f118dde551a919442a49d1f674a751ff7ccbd699ebee1876ec285"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1234/Dovo-Server-Nightly-0.0.9-nightly.1234-linux-x64.tar.gz"
      sha256 "5baa00c738c915b1af4e0577d7dd5bf8cac7a5e01c0b8b627d6f6d4f4fcb005f"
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
