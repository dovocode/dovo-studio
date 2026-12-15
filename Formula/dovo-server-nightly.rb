class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1314"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1314/Dovo-Server-Nightly-0.0.9-nightly.1314-macos-arm64.tar.gz"
      sha256 "8b3481c601acd75512295b23a920cb9769dc40416a98e5fdd8e2df3ff7fed446"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1314/Dovo-Server-Nightly-0.0.9-nightly.1314-linux-arm64.tar.gz"
      sha256 "cd073c8d6653a672c0d8ec0ea8d31ba76b5edce3f02560930d47488fc375d95d"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1314/Dovo-Server-Nightly-0.0.9-nightly.1314-linux-x64.tar.gz"
      sha256 "a442c897d63665d594635b0fde94eb67f11b847f0ac1a696f7b78ef9d1c2750d"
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
