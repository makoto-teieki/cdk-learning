import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as ecsPatterns from "aws-cdk-lib/aws-ecs-patterns";

export class CdkLearningStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // 1. 環境設定の読み込み
    // cdk deploy --context env=dev または --context env=prod で指定された環境名を取得
    const envName = this.node.tryGetContext("env");
    if (!envName) {
      throw new Error(
        'Context variable "env" (e.g., --context env=dev) is required.'
      );
    }

    // 設定ファイル (config/${envName}.json) から環境固有の値を読み込む
    // 例: const config = require(`../config/${envName}.json`); のような形で設定を読み込みます
    // 今回は簡単のため、コード内で直接設定を分岐させます。
    const isProd = envName === "prod";

    // Fargateの最小構成を定義 (無料枠を意識)
    const fargateConfig = {
      cpu: isProd ? 512 : 256, // 開発: 0.25 vCPU, 本番: 0.5 vCPU
      memoryLimitMiB: isProd ? 1024 : 512, // 開発: 512MiB, 本番: 1024MiB
    };

    // 2. VPC (ネットワーク基盤) の作成
    // NAT Gatewayは有料リソースのため、無料枠での学習時は数を 0 に設定します。
    const vpc = new ec2.Vpc(this, `${envName}-Vpc`, {
      maxAzs: 2,
      natGateways: 0,
    });

    // 3. SQS キューの作成 (無料枠が広いので安心)
    const queue = new sqs.Queue(this, `${envName}-MyQueue`, {
      visibilityTimeout: cdk.Duration.seconds(30),
      // リソース名に環境名を含めることで、リソースの衝突を防ぎます
      queueName: `${envName}-my-worker-queue`,
    });

    // 4. ECS クラスターの作成
    const cluster = new ecs.Cluster(this, `${envName}-Cluster`, {
      vpc: vpc,
      clusterName: `${envName}-WorkerCluster`,
    });

    // 5. Fargate 上で動作する ECS ワーカーサービスの定義
    // ecs-patternsライブラリの SqsEventSource (L3 Construct) を利用し、
    // SQSをポーリングするワーカーサービスを簡単に構築します。
    new ecsPatterns.QueueProcessingFargateService(
      this,
      `${envName}-FargateWorkerService`,
      {
        cluster: cluster,
        queue: queue,
        // 使用するコンテナイメージはテスト用の軽量なもの
        image: ecs.ContainerImage.fromRegistry("amazon/amazon-ecs-sample"),

        // 費用を抑えるための設定: 最小スペックと最大タスク数の制限
        memoryLimitMiB: fargateConfig.memoryLimitMiB,
        cpu: fargateConfig.cpu,
        minScalingCapacity: 0, // メッセージがないときはタスクを0にスケールイン
        maxScalingCapacity: 1, // 最大タスク数を1に制限し、コスト増を防ぐ

        // ロググループ名も環境名で分ける
        serviceName: `${envName}-WorkerService`,
      }
    );

    // 6. デプロイ後の確認用出力
    new cdk.CfnOutput(this, `${envName}QueueUrl`, {
      value: queue.queueUrl,
      description: `${envName} SQS Queue URL`,
    });
  }
}
