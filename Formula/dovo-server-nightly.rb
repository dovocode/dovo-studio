class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1142"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1142/Dovo-Server-Nightly-0.0.9-nightly.1142-macos-arm64.tar.gz"
      sha256 "118c428f480e912a273038d07c85a8f356ad49c8ad5e8c1bf0ff5420a664d954"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1142/Dovo-Server-Nightly-0.0.9-nightly.1142-linux-arm64.tar.gz"
      sha256 "0fff2c8a40b0c9e9e75f218f7c1e8728f798206fad9e67c4672e2a6c80ccafaf"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1142/Dovo-Server-Nightly-0.0.9-nightly.1142-linux-x64.tar.gz"
      sha256 "c4ba370a364df740dff90c8ad34db54fb1fd3532af0e198718e4cf5672c0e05f"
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
