class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1249"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1249/Dovo-Server-Nightly-0.0.9-nightly.1249-macos-arm64.tar.gz"
      sha256 "16bdd3de0bffd4047b8a3bbf0141eeb7e60fc346503d0931b04f9fe9d5eb0e91"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1249/Dovo-Server-Nightly-0.0.9-nightly.1249-linux-arm64.tar.gz"
      sha256 "aab0bd23283f449afe6924c782be0f5f7006dc5668a40d26b7b80fd6e443312b"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1249/Dovo-Server-Nightly-0.0.9-nightly.1249-linux-x64.tar.gz"
      sha256 "1b73dfb06adc4da2fe47977f75fe5c475daf0030582b2a6e27bb269160931182"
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
