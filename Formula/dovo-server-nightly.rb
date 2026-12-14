class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1298"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1298/Dovo-Server-Nightly-0.0.9-nightly.1298-macos-arm64.tar.gz"
      sha256 "a4196cd52e5703b0bb6288cf2c86a81027a8bacc1113f38bf752d42f278f0559"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1298/Dovo-Server-Nightly-0.0.9-nightly.1298-linux-arm64.tar.gz"
      sha256 "e1ea071f1a9743c714b2f60be92c9a7830bb03e8ca83816460f06b93dd63dda7"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1298/Dovo-Server-Nightly-0.0.9-nightly.1298-linux-x64.tar.gz"
      sha256 "9b22dd92d746ef7c1d359edfe6ab120d70ba82742e08a64d86c556b2eb29fcca"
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
