class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1149"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1149/Dovo-Server-Nightly-0.0.9-nightly.1149-macos-arm64.tar.gz"
      sha256 "dfc3b5632f53420160221f4aa7c789904a339dc73b3b578e83dd51b32dd82308"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1149/Dovo-Server-Nightly-0.0.9-nightly.1149-linux-arm64.tar.gz"
      sha256 "4bda41d172c9bffbcd3097f0e012af2e9c1628c30c206d858ae53a43bd19cba3"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1149/Dovo-Server-Nightly-0.0.9-nightly.1149-linux-x64.tar.gz"
      sha256 "abe9bc8bba544e85fb7f75fd489d7a63118d0c916e735af3ab81d1ed0c881a97"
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
