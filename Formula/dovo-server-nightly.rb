class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1304"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1304/Dovo-Server-Nightly-0.0.9-nightly.1304-macos-arm64.tar.gz"
      sha256 "4dab9720c37c80925dc95ad24c63b70fb87efdc0653d5ae9e7261fb891aeebbd"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1304/Dovo-Server-Nightly-0.0.9-nightly.1304-linux-arm64.tar.gz"
      sha256 "c05a4add37d69e4e983ebbaa3e047910b2ce2874790d30cc06e9e195820e3c1a"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1304/Dovo-Server-Nightly-0.0.9-nightly.1304-linux-x64.tar.gz"
      sha256 "2d09b145d63340554658b4495f0b97b5d49757ec750d191f528b8b0016002af0"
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
