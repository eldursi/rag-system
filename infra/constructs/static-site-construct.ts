// StaticSiteConstruct: a private S3 bucket + CloudFront distribution (Origin Access Control) serving
// pre-built static assets, with an optional SPA rewrite. Reused for BOTH the published docs site
// (multi-page HTML, no rewrite) and the standalone chat app (Vite SPA, rewrite to index.html) - the
// same pattern project-agent uses for its DocsStack/WebStack.
//
// The bucket is PRIVATE (no public access); only CloudFront (via OAC) can read it - the AWS-recommended
// shape (no legacy public-bucket website hosting). Assets are uploaded by BucketDeployment from a
// pre-built directory (mkdocs `site/` or the app's `dist/`), and the CloudFront cache is invalidated
// on deploy.
import { RemovalPolicy, Duration, CfnOutput } from 'aws-cdk-lib';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { Distribution, ViewerProtocolPolicy, type ErrorResponse } from 'aws-cdk-lib/aws-cloudfront';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';

export interface StaticSiteConstructProps {
  // Path to the PRE-BUILT static asset directory (e.g. repo `site/` or `frontend/apps/standalone/dist`).
  readonly sourcePath: string;
  // SPA rewrite: map 403/404 to /index.html so client-side routes resolve. On for the app, off for docs.
  readonly spaRewrite?: boolean;
  readonly removalPolicy: RemovalPolicy;
}

export class StaticSiteConstruct extends Construct {
  readonly distributionDomainName: string;
  readonly url: string;

  constructor(scope: Construct, id: string, props: StaticSiteConstructProps) {
    super(scope, id);

    const bucket = new Bucket(this, 'Bucket', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL, // private; CloudFront OAC reads it
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: props.removalPolicy,
      autoDeleteObjects: props.removalPolicy === RemovalPolicy.DESTROY,
    });

    // SPA: serve index.html for unknown routes. Docs: real files, so only a soft 404 fallback.
    const errorResponses: ErrorResponse[] = props.spaRewrite
      ? [
          { httpStatus: 403, responseHttpStatus: 200, responsePagePath: '/index.html', ttl: Duration.minutes(5) },
          { httpStatus: 404, responseHttpStatus: 200, responsePagePath: '/index.html', ttl: Duration.minutes(5) },
        ]
      : [];

    const distribution = new Distribution(this, 'Distribution', {
      defaultRootObject: 'index.html',
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket), // OAC - no public bucket, no OAI
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      errorResponses,
      comment: `rag static site (${id})`,
    });

    new BucketDeployment(this, 'Deploy', {
      sources: [Source.asset(props.sourcePath)],
      destinationBucket: bucket,
      distribution, // invalidate the CloudFront cache on each deploy
      distributionPaths: ['/*'],
      prune: true,
    });

    this.distributionDomainName = distribution.distributionDomainName;
    this.url = `https://${distribution.distributionDomainName}/`;
    new CfnOutput(this, 'Url', { value: this.url });
  }
}
